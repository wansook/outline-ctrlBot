"""
Outline API 클라이언트 - AI가 Outline 문서를 읽고 쓸 수 있게 하는 모듈

사용 전 .env 파일에 OUTLINE_URL, OUTLINE_TOKEN 설정 필요
"""

import os
import json
from typing import Optional, Any

import requests
from dotenv import load_dotenv

load_dotenv()

OUTLINE_URL = os.getenv("OUTLINE_URL", "https://outline.njoygo.synology.me:55443").rstrip("/")
OUTLINE_TOKEN = os.getenv("OUTLINE_TOKEN")

API_BASE = f"{OUTLINE_URL}/api"


def _request(endpoint: str, data: Optional[dict] = None, files: Optional[dict] = None) -> dict:
    """Outline RPC API 호출"""
    if not OUTLINE_TOKEN:
        raise ValueError(
            "OUTLINE_TOKEN이 설정되지 않았습니다. "
            ".env 파일에 OUTLINE_TOKEN을 추가하거나 환경변수를 설정하세요."
        )
    url = f"{API_BASE}/{endpoint}"
    headers = {"Authorization": f"Bearer {OUTLINE_TOKEN}"}
    kwargs = {"headers": headers, "timeout": 30}
    if files:
        kwargs["files"] = {k: (None, str(v) if not hasattr(v, "read") else v) for k, v in files.items()}
        if data:
            for k, v in data.items():
                kwargs["files"][k] = (None, str(v))
        resp = requests.post(url, **kwargs)
    else:
        kwargs["json"] = data or {}
        resp = requests.post(url, **kwargs)
    resp.raise_for_status()
    return resp.json()


# --- 읽기 ---

def read_document(doc_id: str) -> str:
    """
    문서 내용을 마크다운으로 읽기

    Args:
        doc_id: 문서 ID (UUID 또는 urlId)

    Returns:
        문서 내용 (마크다운)
    """
    result = _request("documents.export", {"id": doc_id})
    return result.get("data", "")


def get_document_info(doc_id: str) -> dict:
    """
    문서 메타데이터 조회 (제목, ID, 컬렉션 등)

    Args:
        doc_id: 문서 ID

    Returns:
        문서 정보 dict
    """
    result = _request("documents.info", {"id": doc_id})
    return result.get("data", {})


def search_documents(
    query: str, collection_id: Optional[str] = None, limit: int = 25
) -> list[dict]:
    """
    전체 텍스트 검색

    Args:
        query: 검색어
        collection_id: 컬렉션 ID (선택)
        limit: 결과 개수

    Returns:
        검색 결과 리스트 (각 항목은 document, context 등 포함)
    """
    data = {"query": query, "limit": limit}
    if collection_id:
        data["collectionId"] = collection_id
    result = _request("documents.search", data)
    return result.get("data", [])


def list_collections() -> list[dict]:
    """컬렉션 목록 조회"""
    result = _request("collections.list")
    return result.get("data", [])


def list_documents(
    collection_id: Optional[str] = None, limit: int = 25
) -> list[dict]:
    """
    문서 목록 조회

    Args:
        collection_id: 컬렉션 ID (선택)
        limit: 최대 개수
    """
    data = {"limit": limit}
    if collection_id:
        data["collectionId"] = collection_id
    result = _request("documents.list", data)
    return result.get("data", [])


# --- 쓰기 ---

def create_document(
    title: str,
    text: str,
    collection_id: str,
    parent_document_id: Optional[str] = None,
    publish: bool = True,
) -> dict:
    """
    새 문서 생성

    Args:
        title: 제목
        text: 내용 (마크다운)
        collection_id: 컬렉션 ID (필수)
        parent_document_id: 부모 문서 ID (선택)
        publish: 즉시 공개 여부

    Returns:
        생성된 문서 정보
    """
    data = {
        "title": title,
        "text": text,
        "collectionId": collection_id,
        "publish": publish,
    }
    if parent_document_id:
        data["parentDocumentId"] = parent_document_id
    result = _request("documents.create", data)
    return result.get("data", {})


def update_document(
    doc_id: str,
    text: str,
    title: Optional[str] = None,
    append: bool = False,
    publish: bool = False,
) -> dict:
    """
    문서 내용 수정

    Args:
        doc_id: 문서 ID
        text: 새 내용 (마크다운). append=False면 전체 교체, append=True면 끝에 추가
        title: 제목 변경 (선택)
        append: True면 기존 내용 끝에 추가
        publish: 초안이면 공개 처리

    Returns:
        업데이트된 문서 정보
    """
    data = {"id": doc_id, "text": text, "append": append, "publish": publish}
    if title:
        data["title"] = title
    result = _request("documents.update", data)
    return result.get("data", {})


# --- CLI 예제 ---

if __name__ == "__main__":
    import sys

    if len(sys.argv) < 2:
        print("사용법:")
        print("  python outline_client.py read <doc_id>      - 문서 읽기")
        print("  python outline_client.py search <검색어>     - 검색")
        print("  python outline_client.py collections        - 컬렉션 목록")
        print("  python outline_client.py list [collection_id] - 문서 목록")
        sys.exit(1)

    cmd = sys.argv[1].lower()

    if cmd == "read" and len(sys.argv) >= 3:
        print(read_document(sys.argv[2]))

    elif cmd == "search" and len(sys.argv) >= 3:
        query = " ".join(sys.argv[2:])
        for r in search_documents(query):
            doc = r.get("document", r)
            title = doc.get("title", "")
            did = doc.get("id", "")
            ctx = r.get("context", "")
            print(f"- [{title}] (id: {did})")
            if ctx:
                print(f"  ...{ctx[:80]}...")

    elif cmd == "collections":
        for c in list_collections():
            print(f"- {c.get('name', '')} (id: {c.get('id', '')})")

    elif cmd == "list":
        cid = sys.argv[2] if len(sys.argv) >= 3 else None
        for d in list_documents(collection_id=cid):
            print(f"- [{d.get('title', '')}] (id: {d.get('id', '')})")

    else:
        print("알 수 없는 명령 또는 인자 부족")
        sys.exit(1)
