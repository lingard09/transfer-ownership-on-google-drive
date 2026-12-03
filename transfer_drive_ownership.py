#!/usr/bin/env python3
"""
Google Drive Ownership Transfer Script
======================================
Python용 Google Drive API v3를 활용하여 본인이 소유한 My Drive 내
모든 폴더와 파일의 소유권을 같은 Workspace 도메인 내 다른 사용자에게
일괄 이전합니다.

인증 방식:
  - oauth (기본 권장)   : 본인 Google 계정 OAuth 2.0 로그인 (관리자 불필요)
  - service_account      : 서비스 계정 + 도메인 전체 위임 (관리자 세팅 필요)

주요 기능:
  - 소유자 쿼리 기반 전체 파일 수집 (재귀 탐색 보조)
  - 하위 폴더 계층 구조 재귀적 접근
  - 공유 드라이브 항목 자동 스킵
  - 이미 이전된 항목 자동 스킵 (재실행 안전)
  - Dry-run 모드 (기본)
  - JSONL + CSV 이중 로깅 (이전 대상, 소유권 이전 실행 로그)
  - Exponential backoff 재시도
  - 항목별 독립 처리 (실패해도 계속 진행)

참고 문서:
  - https://developers.google.com/workspace/drive/api/guides/transfer-file
  - https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/create

사용법:
  # Dry-run (실제 이전 없이 대상 목록만 출력)
  python transfer_drive_ownership.py --dry-run

  # 실제 소유권 이전 실행
  python transfer_drive_ownership.py --execute

  # 특정 루트 폴더부터 재귀 탐색
  python transfer_drive_ownership.py --root-folder-id FOLDER_ID --execute
"""

from __future__ import annotations

import argparse
import csv
import json
import logging
import os
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import Any, Optional

import httplib2

from google.auth.exceptions import RefreshError
from google.auth.transport.requests import Request as GoogleAuthRequest
from google.oauth2 import service_account
from google.oauth2.credentials import Credentials
from google_auth_oauthlib.flow import InstalledAppFlow
from googleapiclient import discovery
from googleapiclient.errors import HttpError
from dotenv import load_dotenv

# ---------------------------------------------------------------------------
# 상수
# ---------------------------------------------------------------------------

SCOPES = [
    "https://www.googleapis.com/auth/drive",
]

# 페이지당 최대 항목 수 (Drive API 최대 1000)
DEFAULT_PAGE_SIZE = 200

# 재시도 설정
MAX_RETRIES = 5
INITIAL_BACKOFF = 1.0  # 초

# 로그 디렉토리
LOG_DIR = Path(__file__).parent / "logs"
LOG_DIR.mkdir(exist_ok=True)


# ---------------------------------------------------------------------------
# 로깅 설정
# ---------------------------------------------------------------------------

class JsonlLogger:
    """JSONL 형식의 상세 로그를 기록합니다."""

    def __init__(self, log_file: Path) -> None:
        self.log_file = log_file
        self._fp = open(log_file, "a", encoding="utf-8")

    def log(
        self,
        *,
        file_id: str,
        name: str,
        mime_type: str,
        path: str,
        old_owner: str,
        new_owner: str,
        status: str,
        error_message: str = "",
    ) -> None:
        entry = {
            "timestamp": datetime.now().astimezone().isoformat(timespec="seconds"),
            "file_id": file_id,
            "name": name,
            "mime_type": mime_type,
            "path": path,
            "old_owner": old_owner,
            "new_owner": new_owner,
            "status": status,  # "success" | "skipped" | "error" | "dry_run"
            "error_message": error_message,
        }
        self._fp.write(json.dumps(entry, ensure_ascii=False) + "\n")
        self._fp.flush()

    def close(self) -> None:
        self._fp.close()


class CsvLogger:
    """CSV 요약 로그를 기록합니다 (스프레드시트에서 열기 편리)."""

    FIELDNAMES = [
        "timestamp",
        "file_id",
        "name",
        "mime_type",
        "path",
        "old_owner",
        "new_owner",
        "status",
        "error_message",
    ]

    def __init__(self, log_file: Path) -> None:
        self.log_file = log_file
        file_exists = log_file.exists() and log_file.stat().st_size > 0
        self._fp = open(log_file, "a", encoding="utf-8-sig", newline="")
        self._writer = csv.DictWriter(self._fp, fieldnames=self.FIELDNAMES)
        if not file_exists:
            self._writer.writeheader()

    def log(self, **kwargs: Any) -> None:
        row = {field: kwargs.get(field, "") for field in self.FIELDNAMES}
        if not row.get("timestamp"):
            row["timestamp"] = datetime.now().astimezone().isoformat(timespec="seconds")
        self._writer.writerow(row)
        self._fp.flush()

    def close(self) -> None:
        self._fp.close()


def setup_console_logging(verbose: bool = False) -> logging.Logger:
    """콘솔 로거를 설정합니다."""
    logger = logging.getLogger("drive_transfer")
    logger.setLevel(logging.DEBUG if verbose else logging.INFO)
    logger.handlers.clear()

    handler = logging.StreamHandler(sys.stdout)
    handler.setLevel(logging.DEBUG if verbose else logging.INFO)
    formatter = logging.Formatter(
        "%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    handler.setFormatter(formatter)
    logger.addHandler(handler)
    return logger


# ---------------------------------------------------------------------------
# 인증
# ---------------------------------------------------------------------------

def build_service_service_account(
    sa_file: str,
    source_user_email: str,
) -> discovery.Resource:
    """
    서비스 계정 + 도메인 전체 위임으로 source 사용자를 가장(impersonate)하여
    Drive API 서비스 객체를 생성합니다.

    전제 조건:
      - Google Workspace 관리자가 Admin Console > Security >
        API Controls > Domain-wide Delegation 에서 서비스 계정 클라이언트 ID를 추가
      - 필요한 API 스코프(drive) 승인
    """
    credentials = service_account.Credentials.from_service_account_file(
        sa_file, scopes=SCOPES
    )
    # source 사용자로 impersonate
    delegated_credentials = credentials.with_subject(source_user_email)

    service = discovery.build(
        "drive", "v3", credentials=delegated_credentials, cache_discovery=False
    )
    return service


def build_service_oauth(
    client_secrets_file: str,
    token_file: str,
) -> discovery.Resource:
    """
    OAuth 2.0 사용자 동의 플로우로 Drive API 서비스 객체를 생성합니다.
    최초 실행 시 브라우저 인증이 필요하며, 토큰은 token_file 에 저장됩니다.
    """
    creds: Optional[Credentials] = None

    if os.path.exists(token_file):
        creds = Credentials.from_authorized_user_file(token_file, SCOPES)

    if not creds or not creds.valid:
        if creds and creds.expired and creds.refresh_token:
            creds.refresh(GoogleAuthRequest())
        else:
            flow = InstalledAppFlow.from_client_secrets_file(
                client_secrets_file, SCOPES
            )
            creds = flow.run_local_server(port=0)

        # 토큰 저장
        os.makedirs(os.path.dirname(token_file), exist_ok=True)
        with open(token_file, "w") as token:
            token.write(creds.to_json())

    service = discovery.build(
        "drive", "v3", credentials=creds, cache_discovery=False
    )
    return service


# ---------------------------------------------------------------------------
# Drive API 래퍼 (재시도 포함)
# ---------------------------------------------------------------------------

RATE_LIMIT_REASONS = {"rateLimitExceeded", "userRateLimitExceeded"}


def _is_retryable_http_error(e: HttpError) -> bool:
    """429/5xx 와 Drive 의 403 rate limit 오류를 재시도 대상으로 판정합니다."""
    # httplib2.Response 는 dict 하위 클래스라 헤더가 비면 falsy 이므로 getattr 사용
    status = getattr(e.resp, "status", None)
    if status in (429, 500, 502, 503, 504):
        return True
    if status == 403:
        try:
            body = json.loads(e.content.decode("utf-8"))
            reasons = {
                err.get("reason") for err in body.get("error", {}).get("errors", [])
            }
            return bool(reasons & RATE_LIMIT_REASONS)
        except Exception:
            return False
    return False


def api_call_with_retry(
    func,
    *args,
    max_retries: Optional[int] = None,
    logger: logging.Logger = None,
    **kwargs,
) -> Any:
    """
    Exponential backoff 를 적용하여 API 호출을 재시도합니다.
    429, 5xx, 403(rateLimitExceeded/userRateLimitExceeded) 와
    네트워크 오류 시 재시도합니다.

    func 는 googleapiclient 의 HttpRequest 빌더(예: service.files().list)이며,
    이 함수 내부에서 .execute() 를 호출합니다.
    max_retries 를 지정하지 않으면 호출 시점의 전역 MAX_RETRIES 를 사용합니다
    (.env 로 덮어쓴 값이 반영되도록).
    """
    retries = max_retries if max_retries is not None else MAX_RETRIES
    for attempt in range(1, retries + 1):
        try:
            request = func(*args, **kwargs)
            return request.execute()
        except HttpError as e:
            if not _is_retryable_http_error(e) or attempt == retries:
                raise
            reason = f"API 오류 {getattr(e.resp, 'status', '?')}"
        except (OSError, httplib2.HttpLib2Error) as e:
            # 네트워크 계열 오류만 재시도 (프로그래밍 오류는 즉시 전파)
            if attempt == retries:
                raise
            reason = f"네트워크 오류: {e}"

        wait = INITIAL_BACKOFF * (2 ** (attempt - 1))
        if logger:
            logger.warning(
                f"{reason}, {wait:.1f}초 후 재시도 ({attempt}/{retries})"
            )
        time.sleep(wait)

    raise RuntimeError("unreachable")


# ---------------------------------------------------------------------------
# 파일 수집
# ---------------------------------------------------------------------------

def collect_owned_files(
    service: discovery.Resource,
    source_email: str,
    page_size: int,
    logger: logging.Logger,
) -> list[dict]:
    """
    source 사용자가 소유한 모든 My Drive 파일/폴더를 수집합니다.

    'me' in owners 쿼리를 사용하면 재귀 탐색에서 누락될 수 있는
    고아 파일이나 최상위 파일도 모두 포함됩니다.
    """
    files: list[dict] = []
    page_token: Optional[str] = None
    fields = (
        "nextPageToken,files("
        "id,name,mimeType,owners(emailAddress),ownedByMe,"
        "shared,driveId,parents,trashed"
        ")"
    )

    while True:
        # trashed=false: 휴지통 항목 제외
        # 'me' in owners: source 사용자가 소유한 항목만
        query = "'me' in owners and trashed=false"
        kwargs: dict[str, Any] = {
            "q": query,
            "pageSize": page_size,
            "fields": fields,
            "supportsAllDrives": True,
            "includeItemsFromAllDrives": True,
        }
        if page_token:
            kwargs["pageToken"] = page_token

        response = api_call_with_retry(
            service.files().list, **kwargs, logger=logger
        )
        items = response.get("files", [])
        files.extend(items)

        page_token = response.get("nextPageToken")
        if not page_token:
            break

    _attach_paths(files)
    logger.info(f"소유 파일 총 {len(files)}개 수집 완료")
    return files


def _attach_paths(files: list[dict]) -> None:
    """
    수집된 폴더 정보로 각 항목의 경로(_path)를 계산합니다.
    내가 소유하지 않은 상위 폴더는 이름을 알 수 없으므로 '…' 로 표시합니다.
    """
    by_id = {f["id"]: f for f in files}
    cache: dict[str, str] = {}

    def _path(item: dict, depth: int = 0) -> str:
        if item["id"] in cache:
            return cache[item["id"]]
        parents = item.get("parents") or []
        if not parents or depth > 50:
            result = item.get("name", "")
        elif parents[0] in by_id:
            result = f"{_path(by_id[parents[0]], depth + 1)}/{item.get('name', '')}"
        else:
            result = f"…/{item.get('name', '')}"
        cache[item["id"]] = result
        return result

    for f in files:
        f["_path"] = _path(f)


def collect_files_recursive(
    service: discovery.Resource,
    root_folder_id: Optional[str],
    page_size: int,
    logger: logging.Logger,
    source_email: str,
) -> list[dict]:
    """
    특정 루트 폴더부터 재귀적으로 하위 폴더를 순회하며 파일을 수집합니다.
    root_folder_id 가 None 이면 최상위(My Drive 루트)부터 시작합니다.

    주의: 이 방법은 폴더 트리 기반이므로 부모가 없는 고아 파일은
    누락될 수 있습니다. 전체 소유 파일이 필요하면 collect_owned_files() 를
    함께 사용하는 것을 권장합니다.
    """
    files: list[dict] = []
    visited: set[str] = set()
    fields = (
        "nextPageToken,files("
        "id,name,mimeType,owners(emailAddress),ownedByMe,"
        "shared,driveId,parents,trashed"
        ")"
    )

    def _list_children(parent_id: Optional[str]) -> list[dict]:
        children: list[dict] = []
        page_token: Optional[str] = None

        while True:
            if parent_id:
                q = f"'{parent_id}' in parents and trashed=false"
            else:
                q = "'root' in parents and trashed=false"

            kwargs: dict[str, Any] = {
                "q": q,
                "pageSize": page_size,
                "fields": fields,
                "supportsAllDrives": True,
                "includeItemsFromAllDrives": True,
            }
            if page_token:
                kwargs["pageToken"] = page_token

            response = api_call_with_retry(
                service.files().list, **kwargs, logger=logger
            )
            children.extend(response.get("files", []))
            page_token = response.get("nextPageToken")
            if not page_token:
                break

        return children

    def _recurse(parent_id: Optional[str], path: str) -> None:
        children = _list_children(parent_id)
        for item in children:
            if item["id"] in visited:
                continue
            visited.add(item["id"])

            # path 속성 추가
            item["_path"] = f"{path}/{item['name']}" if path else item["name"]

            # 공유 드라이브 항목 스킵
            if item.get("driveId"):
                logger.debug(
                    f"공유 드라이브 항목 스킵: {item['name']} "
                    f"(driveId={item['driveId']})"
                )
                continue

            # 내가 소유한 항목만 이전 대상에 포함
            # (내 폴더 안에 다른 사람이 올린 파일은 이전 불가)
            if item.get("ownedByMe"):
                files.append(item)
            else:
                logger.debug(f"타인 소유 항목 제외: {item['name']}")

            # 폴더면 재귀 (타인 소유 폴더 안에도 내 파일이 있을 수 있음)
            if item["mimeType"] == "application/vnd.google-apps.folder":
                _recurse(item["id"], item["_path"])

    if root_folder_id:
        # 루트 폴더 자체의 메타데이터 가져오기
        root = api_call_with_retry(
            service.files().get,
            fileId=root_folder_id,
            fields="id,name,mimeType,owners(emailAddress),ownedByMe,shared,driveId",
            supportsAllDrives=True,
            logger=logger,
        )
        root["_path"] = root.get("name", root_folder_id)
        if not root.get("driveId") and root.get("ownedByMe"):
            files.append(root)
        _recurse(root_folder_id, root["_path"])
    else:
        _recurse(None, "")

    logger.info(f"재귀 탐색으로 {len(files)}개 항목 수집 완료")
    return files


# ---------------------------------------------------------------------------
# 소유권 이전
# ---------------------------------------------------------------------------

def get_current_owner(item: dict) -> str:
    """파일 딕셔너리에서 현재 소유자 이메일을 추출합니다."""
    owners = item.get("owners", [])
    if owners:
        return owners[0].get("emailAddress", "unknown")
    return "unknown"


def is_already_transferred(item: dict, target_email: str) -> bool:
    """이미 대상 사용자가 소유자인지 확인합니다."""
    owners = item.get("owners", [])
    for owner in owners:
        if (owner.get("emailAddress") or "").lower() == target_email.lower():
            return True
    return False


def find_existing_permission(
    service: discovery.Resource,
    file_id: str,
    target_email: str,
    logger: logging.Logger,
) -> Optional[str]:
    """
    대상 사용자의 기존 permission ID 를 찾습니다.
    이미 권한이 있으면 permissions.update 를 사용해야 합니다.
    """
    try:
        perms = api_call_with_retry(
            service.permissions().list,
            fileId=file_id,
            fields="permissions(id,emailAddress,role,type)",
            supportsAllDrives=True,
            logger=logger,
        )
        for p in perms.get("permissions", []):
            if (p.get("emailAddress") or "").lower() == target_email.lower():
                return p.get("id")
    except HttpError as e:
        logger.debug(f"권한 목록 조회 실패 ({file_id}): {e}")
    return None


def transfer_ownership(
    service: discovery.Resource,
    file_id: str,
    file_name: str,
    target_email: str,
    move_to_root: bool,
    allow_pending_owner: bool,
    logger: logging.Logger,
) -> tuple[str, str]:
    """
    단일 파일/폴더의 소유권을 대상 사용자에게 이전합니다.

    전략:
      1. 대상자의 기존 권한이 있는지 확인
      2. 있으면 permissions.update(role=owner, transferOwnership=true)
      3. 없으면 permissions.create(role=owner, type=user, transferOwnership=true)

    반환값: (status, error_message)
      status: "success" | "pending" | "error"
      에러 시 예외를 발생시키지 않고 ("error", msg) 를 반환합니다.
    """
    # 소유권 이전에서는 알림 이메일이 필수입니다 (API 강제).
    # 공식 문서: "It must not be disabled for ownership transfers."
    existing_perm_id: Optional[str] = None
    try:
        existing_perm_id = find_existing_permission(
            service, file_id, target_email, logger
        )

        if existing_perm_id:
            # 기존 권한을 owner 로 업데이트
            # permissions.update 에는 moveToNewOwnersRoot, sendNotificationEmail
            # 가 공식적으로 지원되지 않을 수 있으므로 보수적으로 최소 파라미터만 사용
            api_call_with_retry(
                service.permissions().update,
                fileId=file_id,
                permissionId=existing_perm_id,
                body={"role": "owner"},
                transferOwnership=True,
                supportsAllDrives=True,
                logger=logger,
            )
            logger.info(f"소유권 이전 완료 (update): {file_name}")
            return ("success", "")

        # 새 권한 생성 - owner 역할
        api_call_with_retry(
            service.permissions().create,
            fileId=file_id,
            body={
                "type": "user",
                "role": "owner",
                "emailAddress": target_email,
            },
            transferOwnership=True,
            supportsAllDrives=True,
            sendNotificationEmail=True,
            moveToNewOwnersRoot=move_to_root,
            logger=logger,
        )
        logger.info(f"소유권 이전 완료 (create): {file_name}")
        return ("success", "")

    except HttpError as e:
        error_msg = str(e)
        if getattr(e.resp, "status", None) == 400 and allow_pending_owner:
            # 개인 계정 간 이전의 경우 pendingOwner 2단계 프로세스 필요
            # (같은 Workspace 내 이전에서는 400 이 다른 원인일 수 있으므로
            #  --allow-pending-owner 를 지정한 경우에만 시도)
            try:
                if existing_perm_id:
                    # 대상자에게 기존 권한이 있으면 update 로 pendingOwner 설정
                    api_call_with_retry(
                        service.permissions().update,
                        fileId=file_id,
                        permissionId=existing_perm_id,
                        body={
                            "role": "writer",
                            "pendingOwner": True,
                        },
                        supportsAllDrives=True,
                        logger=logger,
                    )
                else:
                    # 새 권한 생성으로 pendingOwner 설정
                    api_call_with_retry(
                        service.permissions().create,
                        fileId=file_id,
                        body={
                            "type": "user",
                            "role": "writer",
                            "emailAddress": target_email,
                            "pendingOwner": True,
                        },
                        supportsAllDrives=True,
                        sendNotificationEmail=True,
                        logger=logger,
                    )
                logger.info(
                    f"소유권 이전 요청 발송 (pendingOwner): {file_name} "
                    f"- 대상자가 수락해야 완료됩니다"
                )
                return ("pending", "")
            except HttpError as e2:
                err2 = str(e2)
                logger.error(
                    f"소유권 이전 실패 (pendingOwner 재시도): {file_name} - {e2}"
                )
                return ("error", err2)
        logger.error(f"소유권 이전 실패: {file_name} - {e}")
        return ("error", error_msg)

    except Exception as e:
        error_msg = str(e)
        logger.error(f"예상치 못한 오류: {file_name} - {e}")
        return ("error", error_msg)


# ---------------------------------------------------------------------------
# 메인 로직
# ---------------------------------------------------------------------------

def run_transfer(
    service: discovery.Resource,
    source_email: str,
    target_email: str,
    dry_run: bool,
    root_folder_id: Optional[str],
    recursive_only: bool,
    page_size: int,
    move_to_root: bool,
    allow_pending_owner: bool,
    api_sleep: float,
    logger: logging.Logger,
) -> dict:
    """
    전체 이전 프로세스를 실행합니다.

    반환값: 요약 딕셔너리
    """
    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")
    jsonl_log = JsonlLogger(LOG_DIR / f"transfer_{timestamp}.jsonl")
    csv_log = CsvLogger(LOG_DIR / f"transfer_{timestamp}.csv")

    summary = {
        "total": 0,
        "success": 0,
        "pending": 0,
        "skipped": 0,
        "error": 0,
        "dry_run": 0,
    }

    try:
        # 1. 파일 수집
        if root_folder_id:
            logger.info(
                f"루트 폴더(ID: {root_folder_id})부터 재귀 탐색을 시작합니다"
            )
            files = collect_files_recursive(
                service, root_folder_id, page_size, logger, source_email
            )
        elif recursive_only:
            logger.info("재귀 탐색 모드: My Drive 루트부터 순회합니다")
            files = collect_files_recursive(
                service, None, page_size, logger, source_email
            )
        else:
            logger.info(
                f"소유자 쿼리 모드: {source_email} 이(가) 소유한 "
                f"모든 파일을 수집합니다"
            )
            files = collect_owned_files(
                service, source_email, page_size, logger
            )

        # 2. 공유 드라이브 항목 필터링 및 로깅
        shared_drive_items = [f for f in files if f.get("driveId")]
        if shared_drive_items:
            logger.info(
                f"공유 드라이브 항목 {len(shared_drive_items)}개 스킵 "
                f"(소유권 이전 미지원)"
            )
            for item in shared_drive_items:
                jsonl_log.log(
                    file_id=item.get("id", ""),
                    name=item.get("name", ""),
                    mime_type=item.get("mimeType", ""),
                    path=item.get("_path", item.get("name", "")),
                    old_owner=get_current_owner(item),
                    new_owner=target_email,
                    status="skipped",
                    error_message="Shared drive ownership transfer not supported",
                )
                csv_log.log(
                    file_id=item.get("id", ""),
                    name=item.get("name", ""),
                    mime_type=item.get("mimeType", ""),
                    path=item.get("_path", item.get("name", "")),
                    old_owner=get_current_owner(item),
                    new_owner=target_email,
                    status="skipped",
                    error_message="Shared drive ownership transfer not supported",
                )

        my_drive_files = [f for f in files if not f.get("driveId")]
        summary["total"] = len(my_drive_files)

        logger.info(f"처리 대상: {len(my_drive_files)}개 항목")
        logger.info(f"대상 사용자: {target_email}")
        logger.info(f"Dry-run 모드: {'예' if dry_run else '아니오 (실제 이전)'}")
        print()

        if dry_run:
            # Dry-run: 대상 목록만 출력
            print("=" * 80)
            print("  DRY RUN - 실제 소유권 이전은 수행되지 않습니다")
            print("=" * 80)
            print(
                f"{'순번':<6} {'파일명':<40} {'타입':<25} {'소유자':<30}"
            )
            print("-" * 80)
            for i, item in enumerate(my_drive_files, 1):
                name = item.get("name", "")[:38]
                mime = item.get("mimeType", "")[:23]
                owner = get_current_owner(item)[:28]
                path = item.get("_path", name)
                print(
                    f"{i:<6} {name:<40} {mime:<25} {owner:<30}"
                )

                jsonl_log.log(
                    file_id=item["id"],
                    name=item.get("name", ""),
                    mime_type=item.get("mimeType", ""),
                    path=path,
                    old_owner=get_current_owner(item),
                    new_owner=target_email,
                    status="dry_run",
                )
                csv_log.log(
                    file_id=item["id"],
                    name=item.get("name", ""),
                    mime_type=item.get("mimeType", ""),
                    path=path,
                    old_owner=get_current_owner(item),
                    new_owner=target_email,
                    status="dry_run",
                    error_message="",
                )
                summary["dry_run"] += 1

            print("=" * 80)
            print(
                f"\n총 {summary['dry_run']}개 항목이 소유권 이전 대상입니다."
            )
            print("실제 이전을 실행하려면 --execute 플래그를 사용하세요.")
            return summary

        # 3. 실제 소유권 이전
        for i, item in enumerate(my_drive_files, 1):
            file_id = item["id"]
            file_name = item.get("name", "")
            mime_type = item.get("mimeType", "")
            path = item.get("_path", file_name)
            old_owner = get_current_owner(item)

            logger.info(
                f"[{i}/{summary['total']}] 처리 중: {file_name} "
                f"({mime_type})"
            )

            # 이미 대상자가 소유자인지 확인
            if is_already_transferred(item, target_email):
                logger.info(f"  -> 스킵: 이미 {target_email}이(가) 소유자입니다")
                jsonl_log.log(
                    file_id=file_id,
                    name=file_name,
                    mime_type=mime_type,
                    path=path,
                    old_owner=old_owner,
                    new_owner=target_email,
                    status="skipped",
                    error_message="Already owned by target",
                )
                csv_log.log(
                    file_id=file_id,
                    name=file_name,
                    mime_type=mime_type,
                    path=path,
                    old_owner=old_owner,
                    new_owner=target_email,
                    status="skipped",
                    error_message="Already owned by target",
                )
                summary["skipped"] += 1
                continue

            # 소유권 이전 실행
            status, error_msg = transfer_ownership(
                service,
                file_id,
                file_name,
                target_email,
                move_to_root,
                allow_pending_owner,
                logger,
            )

            jsonl_log.log(
                file_id=file_id,
                name=file_name,
                mime_type=mime_type,
                path=path,
                old_owner=old_owner,
                new_owner=target_email,
                status=status,
                error_message=error_msg,
            )
            csv_log.log(
                file_id=file_id,
                name=file_name,
                mime_type=mime_type,
                path=path,
                old_owner=old_owner,
                new_owner=target_email,
                status=status,
                error_message=error_msg,
            )

            if status == "success":
                summary["success"] += 1
            elif status == "pending":
                summary["pending"] += 1
            else:
                summary["error"] += 1

            # API rate limit 방지
            if api_sleep > 0:
                time.sleep(api_sleep)

        return summary

    finally:
        jsonl_log.close()
        csv_log.close()


# ---------------------------------------------------------------------------
# CLI
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(
        description="Google Drive 소유권 일괄 이전 스크립트",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog="""
예제:
  # Dry-run (대상 목록만 출력)
  python transfer_drive_ownership.py --dry-run

  # 실제 소유권 이전 실행 (Workspace)
  python transfer_drive_ownership.py --execute

  # 특정 폴더부터 재귀 탐색하며 이전
  python transfer_drive_ownership.py --root-folder-id FOLDER_ID --execute

  # 재귀 탐색만 사용 (owner query 없이)
  python transfer_drive_ownership.py --recursive-only --execute
        """,
    )
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument(
        "--dry-run",
        action="store_true",
        default=False,
        help="실제 이전 없이 대상 목록만 출력합니다 (기본 동작)",
    )
    mode.add_argument(
        "--execute",
        action="store_true",
        default=False,
        help="실제 소유권 이전을 실행합니다 (dry-run 이 아님)",
    )
    parser.add_argument(
        "--root-folder-id",
        type=str,
        default=None,
        help="특정 폴더부터 재귀 탐색을 시작합니다 (미지정 시 소유자 쿼리 사용)",
    )
    parser.add_argument(
        "--recursive-only",
        action="store_true",
        default=False,
        help="owner query 대신 재귀 탐색만 사용합니다",
    )
    parser.add_argument(
        "--auth-mode",
        type=str,
        choices=["service_account", "oauth"],
        default=None,
        help="인증 방식 (기본값: .env 의 AUTH_MODE)",
    )
    parser.add_argument(
        "--source-email",
        type=str,
        default=None,
        help="소유권을 이전할 원본 사용자 이메일 (기본값: .env)",
    )
    parser.add_argument(
        "--target-email",
        type=str,
        default=None,
        help="소유권을 받을 대상 사용자 이메일 (기본값: .env)",
    )
    parser.add_argument(
        "--move-to-new-owners-root",
        action="store_true",
        default=None,
        help="이전 후 새 소유자의 My Drive 루트로 이동 (기본값: false)",
    )
    parser.add_argument(
        "--allow-pending-owner",
        action="store_true",
        default=None,
        help=(
            "Workspace 내 즉시 이전이 400 으로 실패하면 pendingOwner(수락 대기) "
            "방식으로 재시도합니다. 개인 Gmail 계정 간 이전에만 필요합니다."
        ),
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        default=False,
        help="상세 로그 출력",
    )
    args = parser.parse_args()

    # .env 로드
    load_dotenv()

    # 인증 방식
    auth_mode = args.auth_mode or os.getenv("AUTH_MODE", "oauth")

    # 이메일
    source_email = args.source_email or os.getenv("SOURCE_USER_EMAIL")
    target_email = args.target_email or os.getenv("TARGET_USER_EMAIL")

    # 설정값
    move_to_root = (
        args.move_to_new_owners_root
        if args.move_to_new_owners_root is not None
        else os.getenv("MOVE_TO_NEW_OWNERS_ROOT", "false").lower() == "true"
    )
    allow_pending_owner = (
        args.allow_pending_owner
        if args.allow_pending_owner is not None
        else os.getenv("ALLOW_PENDING_OWNER", "false").lower() == "true"
    )
    api_sleep = float(os.getenv("API_SLEEP_SECONDS", "0.1"))
    page_size = int(os.getenv("PAGE_SIZE", str(DEFAULT_PAGE_SIZE)))

    # .env 의 MAX_RETRIES 값을 글로벌 상수에 반영
    global MAX_RETRIES
    MAX_RETRIES = int(os.getenv("MAX_RETRIES", str(MAX_RETRIES)))

    # 로거
    logger = setup_console_logging(args.verbose)

    # 검증
    if not target_email:
        logger.error(
            "대상 사용자 이메일이 지정되지 않았습니다. "
            "--target-email 또는 .env 의 TARGET_USER_EMAIL 을 설정하세요."
        )
        sys.exit(1)

    if auth_mode == "service_account" and not source_email:
        logger.error(
            "서비스 계정 모드에서는 source 사용자 이메일이 필요합니다. "
            "--source-email 또는 .env 의 SOURCE_USER_EMAIL 을 설정하세요."
        )
        sys.exit(1)

    # dry-run vs execute (기본값: dry-run)
    dry_run = not args.execute

    if not dry_run:
        print("=" * 80)
        print("  경고: 실제 소유권 이전을 실행합니다!")
        print(f"  원본 소유자: {source_email or 'OAuth 사용자'}")
        print(f"  대상 소유자: {target_email}")
        print("  이 작업은 되돌리기 어렵습니다.")
        print("=" * 80)
        response = input("\n계속하시겠습니까? (yes/no): ")
        if response.lower() != "yes":
            logger.info("실행이 취소되었습니다.")
            sys.exit(0)

    # 인증 및 서비스 빌드
    logger.info(f"인증 방식: {auth_mode}")

    try:
        if auth_mode == "service_account":
            sa_file = os.getenv(
                "SERVICE_ACCOUNT_FILE", "./credentials/service-account.json"
            )
            if not os.path.exists(sa_file):
                logger.error(
                    f"서비스 계정 파일을 찾을 수 없습니다: {sa_file}\n"
                    "Google Cloud Console 에서 서비스 계정 키를 다운로드하여 "
                    "credentials/ 디렉토리에 배치하세요."
                )
                sys.exit(1)

            logger.info(f"서비스 계정으로 인증 중... (impersonate: {source_email})")
            service = build_service_service_account(sa_file, source_email)

        elif auth_mode == "oauth":
            client_secrets = os.getenv(
                "OAUTH_CLIENT_SECRETS_FILE",
                "./credentials/client_secrets.json",
            )
            token_file = os.getenv(
                "OAUTH_TOKEN_FILE", "./credentials/token.json"
            )
            if not os.path.exists(client_secrets):
                logger.error(
                    f"OAuth 클라이언트 시크릿 파일을 찾을 수 없습니다: "
                    f"{client_secrets}\n"
                    "Google Cloud Console 에서 OAuth 2.0 클라이언트 ID "
                    "JSON을 다운로드하여 credentials/ 디렉토리에 배치하세요."
                )
                sys.exit(1)

            logger.info("OAuth 2.0 인증 중...")
            service = build_service_oauth(client_secrets, token_file)

        else:
            logger.error(f"알 수 없는 인증 방식: {auth_mode}")
            sys.exit(1)

    except RefreshError as e:
        logger.error(f"인증 토큰 갱신 실패: {e}")
        sys.exit(1)
    except Exception as e:
        logger.error(f"인증 실패: {e}")
        sys.exit(1)

    logger.info("Google Drive API 서비스 연결 완료")

    # 이전 실행
    summary = run_transfer(
        service=service,
        source_email=source_email or "oauth-user",
        target_email=target_email,
        dry_run=dry_run,
        root_folder_id=args.root_folder_id,
        recursive_only=args.recursive_only,
        page_size=page_size,
        move_to_root=move_to_root,
        allow_pending_owner=allow_pending_owner,
        api_sleep=api_sleep,
        logger=logger,
    )

    # 결과 출력
    print()
    print("=" * 80)
    print("  실행 결과 요약")
    print("=" * 80)
    print(f"  총 대상 항목:  {summary['total']}")
    if dry_run:
        print(f"  Dry-run 표시:  {summary['dry_run']}")
    else:
        print(f"  이전 성공:     {summary['success']}")
        if allow_pending_owner:
            print(f"  이전 대기:     {summary['pending']} (대상자 수락 필요)")
        print(f"  스킵:          {summary['skipped']}")
        print(f"  오류:          {summary['error']}")
    print("=" * 80)
    print(f"\n로그 파일: {LOG_DIR}/")
    logger.info("완료")


if __name__ == "__main__":
    main()
