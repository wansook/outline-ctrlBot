"""
AI가 Outline을 읽고 수정하는 예제

이 스크립트는 AI(Cursor 등)가 참고할 수 있는 사용 패턴을 보여줍니다.
"""

from outline_client import (
    read_document,
    update_document,
    create_document,
    search_documents,
    list_collections,
    list_documents,
)


def example_read_and_summarize(doc_id: str):
    """문서를 읽고 요약하는 패턴"""
    content = read_document(doc_id)
    # AI가 content를 분석해 요약/가공
    return content


def example_search_and_update(query: str, new_section: str):
    """검색 후 해당 문서에 내용 추가"""
    results = search_documents(query)
    if not results:
        return None
    doc = results[0].get("document", results[0])
    doc_id = doc.get("id")
    update_document(doc_id, text=f"\n\n{new_section}", append=True)
    return doc_id


def example_create_from_template(collection_id: str, title: str, content: str):
    """새 문서 생성"""
    return create_document(
        title=title,
        text=content,
        collection_id=collection_id,
        publish=True,
    )


def example_replace_content(doc_id: str, new_content: str):
    """문서 전체 내용 교체"""
    return update_document(doc_id, text=new_content)


if __name__ == "__main__":
    # 컬렉션 ID 확인
    print("컬렉션 목록:")
    for c in list_collections():
        print(f"  {c.get('name', '')}: {c.get('id', '')}")
