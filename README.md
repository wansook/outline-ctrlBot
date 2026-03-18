# Outline CtrlBot

[Outline](https://github.com/outline/outline) 위키를 읽고 쓸 수 있는 **웹 앱** + Python/API 클라이언트입니다.

설치된 Outline: `https://outline.njoygo.synology.me:55443/`

---

## 웹 앱 (Node.js) - 권장

브라우저에서 문서 검색, 읽기, 수정, 생성이 가능합니다.

### 설치 및 실행

```bash
# 의존성 설치
npm install

# .env 설정 (아래 참고)
cp .env.example .env

# 서버 실행
npm start
```

브라우저에서 **http://localhost:3000** 접속

### Gemini AI

문서를 연 상태에서 하단 **Gemini AI** 패널을 사용할 수 있습니다.

- 요청 입력 (예: "요약해줘", "영어로 번역해줘", "문단별로 정리해줘")
- **실행** → AI가 현재 문서 내용을 참고해 처리
- **문서에 적용** → 결과를 문서에 반영 (저장 버튼으로 Outline에 저장)

### 설정

`.env` 파일:

```env
OUTLINE_URL=https://outline.njoygo.synology.me:55443
OUTLINE_TOKEN=outline_xxxxxxxxxxxx
GEMINI_API_KEY=your_gemini_api_key
```

- **Outline API 키**: 설정 → API → API 키 생성  
  https://outline.njoygo.synology.me:55443/settings/tokens  
- **Gemini API 키**: [Google AI Studio](https://aistudio.google.com/apikey)에서 발급

### 웹 API 엔드포인트

AI·다른 도구에서 호출 가능:

| 메서드 | 경로 | 설명 |
|--------|------|------|
| GET | `/api/collections` | 컬렉션 목록 |
| GET | `/api/documents?collectionId=` | 문서 목록 |
| GET | `/api/documents/search?q=` | 검색 |
| GET | `/api/documents/:id` | 문서 읽기 |
| POST | `/api/documents` | 문서 생성 |
| PUT | `/api/documents/:id` | 문서 수정 |

---

## Python 클라이언트 (선택)

```bash
pip install -r requirements.txt
```

```python
from outline_client import read_document, update_document, search_documents

content = read_document("doc-id")
update_document("doc-id", text="새 내용")
for r in search_documents("검색어"):
    print(r.get("document", r).get("title"))
```

### CLI

```bash
python outline_client.py read <doc_id>
python outline_client.py search "검색어"
python outline_client.py collections
```

---

## 요구사항

- **웹**: Node.js 18+ (내장 fetch 사용)
- **Python**: Python 3.9+
