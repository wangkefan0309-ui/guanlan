<p align="center">
  <img src="docs/assets/tidepool-logo.svg" alt="Tidepool" width="84" height="84">
</p>

<h1 align="center">Tidepool · 피드는 Vault 밖 격리 풀에서 읽고, 오래 남을 5%만 노트로</h1>

<p align="center"><em>Catch the web's tide outside your vault. Keep only what lasts.</em><br>Obsidian을 위한 로컬 우선(Local-first) RSS · YouTube · 팟캐스트 · 웹 클리핑 워크벤치. 정리되지 않은 원본 피드는 플러그인 전용 격리 풀에 보관하고, 하이라이트와 사유를 거쳐 선별한 정독 카드와 주제 Wiki만 Vault에 저장합니다.</p>

<p align="center">
  <img src="https://img.shields.io/badge/version-v1.0.0-22615c" alt="버전: v1.0.0">
  <img src="https://img.shields.io/badge/Obsidian-desktop%201.13%2B-7454aa" alt="Obsidian: 데스크톱 1.13 이상">
  <img src="https://img.shields.io/badge/backend-none%20required-2c5d63" alt="백엔드 불필요">
  <img src="https://img.shields.io/badge/license-MIT-4c6c6c" alt="라이선스: MIT">
</p>

<p align="center">
  <a href="README.md">English</a> · <a href="README.zh-CN.md">简体中文</a> · <a href="README.zh-TW.md">繁體中文</a> · <a href="README.ja.md">日本語</a> · <a href="README.de.md">Deutsch</a>
</p>
<p align="center">
  <a href="#빠른-시작">빠른 시작</a> · <a href="#100-주요-변화">1.0.0 주요 변화</a> · <a href="#화면-안내">화면 안내</a> · <a href="#ai-모델-및-선택-기능">AI 및 선택 설정</a> · <a href="#만든-이유">만든 이유</a>
</p>

**Tidepool(구 Guanlan Reader)** 은 RSS/Atom, 팟캐스트, YouTube 채널, WeChat 공식 계정 RSS, 웹 기사 클립을 Obsidian 안의 차분한 하나의 작업 공간으로 모아 주는 플러그인입니다. **v1.0.0부터는 별도 백엔드 서버를 띄울 필요 없이** 플러그인 단독으로 바로 사용할 수 있습니다.

## 빠른 시작

**백엔드 불필요 · API 키 불필요.** Tidepool은 무료이며, API 키를 입력하지 않아도 완전한 로컬 읽기 도구로 바로 동작합니다. (현재 플러그인 UI는 영어와 중국어 간체를 지원하며, 한국어 Obsidian에서는 기본 영어 UI로 표시됩니다.)

1. **Obsidian 데스크톱 1.13 이상**에서 **설정 → 커뮤니티 플러그인 → 탐색**을 열고 **Tidepool**(플러그인 ID는 기존과 동일한 `source-workbench`)을 설치하고 활성화합니다. [커뮤니티 플러그인 페이지](https://community.obsidian.md/plugins/source-workbench)
2. 왼쪽 리본의 Tidepool 아이콘을 눌러 워크벤치를 엽니다. 첫 실행 가이드에서 추천 피드 팩을 고르거나 **Sources**에 RSS / Atom / 팟캐스트 / YouTube 채널 URL을 붙여넣고 **Sync All**을 클릭하세요. **Today** 상단 입력창에 웹 기사 URL을 붙여넣고 `Enter`를 누르면 전문을 바로 클립할 수 있으며, 로컬 Markdown / SRT / VTT 파일도 가져올 수 있습니다.
3. 항목을 클릭하면 내장 **몰입형 리더(Immersive Reader)** 가 열립니다. 텍스트를 드래그해 하이라이트하거나 여백 메모를 남기고(기본 `Ctrl+C` 복사 유지), 요약만 제공하는 피드는 **Fetch Full Text** 한 번으로 전문을 가져오세요. 오래 남길 가치가 있는 글만 오른쪽 **Distill** 드로어를 열어 깔끔한 Markdown 정독 카드로 만들거나 주제 Wiki에 병합하고, Claudian 또는 원하는 외부 AI 에이전트로 넘길 수 있습니다.

> **Guanlan Reader 0.24.0에서 업그레이드하시나요?** 플러그인 ID(`source-workbench`)와 작성자(`Fan`)가 그대로 유지됩니다. 커뮤니티 플러그인 화면에서 `1.0.0`으로 바로 업데이트해도 기존 설정, 외부 아카이브 경로, 저장된 글, 메모, 읽기 진행 상황이 **수동 마이그레이션 없이 그대로 보존**됩니다.

## 1.0.0 주요 변화

- **백엔드 없는 순수 플러그인 기본 아키텍처**: RSS/Atom, 팟캐스트, YouTube, WeChat 단일 계정 RSS 직접 동기화, 웹 전문 클리핑, OPML 가져오기/내보내기를 플러그인에 통합했습니다. Node.js 보조 서버는 이제 완전한 선택 사항입니다.
- **읽기 풀(Stream)과 Vault(지식)의 물리적 격리**: 신규 설치 시 원본 피드와 클립은 `<vault.configDir>/plugins/source-workbench/pool/`에 분할 지연 로딩 인덱스(Schema v2)로 저장되어 Obsidian 노트 트리를 어지럽히지 않습니다. Vault에는 사용자가 직접 선별한 정독 카드와 주제 Wiki(순수 Markdown + YAML 출처)만 기록됩니다.
- **Obsidian 네이티브 UI & 몰입형 리더**: 무거운 사이드바를 없애고 깔끔한 단일 행 헤더(`Today | Discover | Library | Sources`)로 개편했습니다. GFM 표를 지원하는 안전한 정적 Markdown 렌더러(소스 코드 내 `innerHTML` 0건), W3C 텍스트 인용 기반 하이라이트·메모, 썸네일 우선 YouTube 재생과 3단계 자막 연동(InnerTube → 로컬 `yt-dlp` → 수동 SRT/VTT), 요약 피드 원클릭/자동 전문 추출, 집중 전체 화면(`F`)을 제공합니다.
- **멀티 프로토콜 AI 동반 읽기 & 5% 지식화**: `openai-chat`, `anthropic-messages`, `gemini-content` 3종 프로토콜과 8개 기본 프리셋(OpenAI, Anthropic, Gemini, DeepSeek, OpenRouter, SiliconFlow, Kimi, Ollama 및 커스텀)을 네이티브 지원합니다. 사이드 AI 채팅, 고밀도 정독 카드, 다중 페이지 주제 Wiki 병합은 물론, Claudian 및 외부 AI로 자유롭게 이어가는 개방형 핸드오프를 제공합니다.
- **분야 횡단 발견 & GitHub 소스 심층 분석 2.0**: 구독 목록 밖의 좋은 글을 찾아 주는 Cross-Domain Picks와, 고정 커밋의 디렉터리 트리·README·매니페스트를 근거로 아키텍처를 풀어 주는 GitHub Teardowns를 내장했습니다.
- **대용량 피드 안정성 & Scorecard 준수**: XML/HTML 파서를 `fast-xml-parser`(1 MB UTF-8 초과 피드는 격리된 Web Worker에서 처리해 대용량 팟캐스트 XML 충돌 해결)와 `htmlparser2`로 전환했으며 `eslint-plugin-obsidianmd` 경고 0건을 통과했습니다.

## 화면 안내

아래 스크린샷은 **Obsidian 데스크톱 1.15.1** 환경의 **Tidepool 1.0.0**(영어 UI)에서 실제 촬영한 화면입니다. 플러그인 UI 언어는 영어와 중국어 간체를 지원합니다.

### Today & 몰입형 리더

최신 구독 확인, 한 줄 URL 클리핑, 하이라이트·메모 작성, 오른쪽 **Distill** 드로어에서의 정독 카드·주제 Wiki 출력까지 한 화면에서 자연스럽게 이어집니다.

![Tidepool Today 화면과 몰입형 리더, 하이라이트, GFM 표, Distill 드로어](docs/assets/readme-1.0/reader-en.png)

### Library & 요약 피드 원클릭 전문 추출

격리 풀에 보관된 글을 읽기 상태, 출처, 콘텐츠 유형, 기간의 4가지 조건과 6가지 정렬로 빠르게 찾습니다. 요약만 내려오는 RSS 글은 상단의 **Fetch Full Text** 배너를 눌러 읽기 위치와 하이라이트를 유지한 채 전문으로 업그레이드할 수 있습니다.

![Tidepool Library의 4축 필터와 요약 피드 원클릭 전문 추출](docs/assets/readme-1.0/library-en.png)

<details>
<summary>Discover 화면 보기 (Cross-Domain Picks & GitHub Teardowns)</summary>

![Tidepool Discover의 분야 횡단 추천과 GitHub Teardowns 탭](docs/assets/readme-1.0/discover-en.png)

</details>

<details>
<summary>Sources 화면 보기 (직접 구독 관리 & 소스별 자동 전문 추출)</summary>

![Tidepool Sources의 RSS, YouTube, 팟캐스트 구독 관리와 OPML 입출력](docs/assets/readme-1.0/sources-en.png)

</details>

## 전체 워크플로우

[![Tidepool v1.0 워크플로우: 직접 구독, 웹 클립, 발견 항목은 격리 풀로 들어가고 선별된 정독 카드와 주제 Wiki만 Vault에 저장됩니다.](docs/workflow/public/ko/readme-overview.svg)](docs/workflow/public/ko/readme-overview.svg)

구독 새 글, 웹 클립, 로컬 파일, Discover에서 저장한 글은 모두 플러그인 격리 풀에 머뭅니다. 그 안에서 차분히 읽고 하이라이트한 뒤, 정말 오래 간직할 5%만 순수 Markdown 노트로 Vault에 승격시킵니다. [큰 그림으로 보기](docs/workflow/public/ko/readme-overview.svg) · [선택형 보조 서버 상세 문서(영문)](docs/workflow/public/en/README.md)

## AI 모델 및 선택 기능

필요한 기능만 골라 켤 수 있으며, 유료 클라우드 구독이나 특정 도구 종속이 없습니다.

| 원하는 작업 | 필요한 설정 |
| --- | --- |
| RSS/Atom · 팟캐스트 · YouTube 구독, 웹 클립, 하이라이트 및 메모 | **플러그인 단독 사용** (API 키 · 백엔드 서버 불필요) |
| 사이드 AI 동반 읽기, 정독 카드 생성, 주제 Wiki 병합, Discover, GitHub 소스 분석 | **Settings → AI Model**에서 원하는 모델 연결 (OpenAI / Anthropic / Gemini / DeepSeek / OpenRouter / SiliconFlow / Kimi / Ollama / 커스텀) |
| Claudian 또는 외부 AI 에이전트와 협업 | **Distill** 드로어의 **Copy Context**로 어떤 에이전트에든 붙여넣기, 또는 [Claudian](https://github.com/YishenTu/claudian#requirements) 원클릭 세션 전달 |
| Obsidian이 닫혀 있을 때도 상시 수집, Bilibili RSSHub, X 검색 | 선택 사항: 셀프 호스트 보조 수집 서버를 실행하고 **Settings → Advanced**에서 연결 |

### AI 모델 연결하기 (선택)

1. **Settings → Tidepool → AI Model**을 엽니다.
2. 기본 프리셋(DeepSeek, OpenAI, Anthropic, Gemini, 로컬 Ollama 등)이나 **Custom**을 선택하고 API 키와 모델명을 입력합니다.
3. **Test Connection**으로 연결을 확인한 뒤 **Save**를 누릅니다.
4. **Knowledge Distillation**에서 정독 카드와 주제 Wiki 저장 폴더(기본값: `Guanlan/Readings`, `Guanlan/Wiki`)를 확인합니다.

<details>
<summary>선택 사항: 셀프 호스트 보조 수집 서버 실행</summary>

v1.0.0에서는 일반적으로 보조 서버가 필요하지 않습니다. 백그라운드 상시 폴링, Bilibili RSSHub, 서버 PDF 추출, X 검색이 필요할 때만 실행하세요.

1. [1.0.0 소스 ZIP](https://github.com/wangkefan0309-ui/guanlan/archive/refs/tags/1.0.0.zip)을 풀고 **Node.js 22.13 이상**에서 다음을 실행합니다.

   ```sh
   npm ci
   npm run dev:server
   ```

2. **Settings → Tidepool → Advanced**에서 보조 서버를 켜고 `http://127.0.0.1:27183`과 `.local/server/token.txt`의 토큰을 입력해 저장합니다. [수집 설정 가이드(중국어)](docs/collection-setup.md)

</details>

<details>
<summary>GitHub Releases에서 수동 설치하기</summary>

[GitHub Releases](https://github.com/wangkefan0309-ui/guanlan/releases/latest)에서 `manifest.json`, `main.js`, `styles.css`를 내려받아 Vault 안의 `.obsidian/plugins/source-workbench/`에 복사한 뒤 **Tidepool**을 활성화하세요. 소스에서 직접 빌드하려면 `npm ci && npm run build`를 실행합니다(`dist/plugin/`에 생성). [업데이트 안내(중국어)](docs/plugin-updates.md)

</details>

## 만든 이유

어느 순간부터 글을 읽는 것보다 글을 찾아다니는 데 더 많은 에너지를 쓰고 있었습니다. 작가마다 다른 플랫폼을 열다 보면 알고리즘 추천과 짧은 영상에 집중력을 빼앗기기 일쑤였고, 어렵게 저장한 웹 클립을 전부 Obsidian Vault에 넣자 몇 달 만에 검색창이 읽지 않은 원본 글로 가득 차 버렸습니다.

**주의력은 희소하고 소중한 자원입니다.** 그래서 **Tidepool(조수 웅덩이)** 이라는 이름을 붙였습니다. 매일 밀려오는 웹의 조류는 Vault 바깥의 조용한 풀에서 받아들이고, 내 생각과 밑줄이 실제로 남은 **5%의 본질**만 출처가 명확한 순수 Markdown 노트로 Vault에 들이는 것—그것을 v1.0.0에서는 백엔드 설치 부담 없는 순수 플러그인으로 완성했습니다.

## 플랫폼별 연결 방식

| 소스 | v1.0.0 지원 방식 |
| --- | --- |
| **RSS / Atom / 뉴스레터 / 팟캐스트** | **Sources**에 피드 URL을 붙여넣어 바로 동기화. 1 MB(UTF-8) 초과 대용량 XML은 격리 Web Worker로 안전하게 파싱하며, 소스별 **Auto Full Text**와 OPML 입출력을 지원합니다. |
| **웹 기사** | **Today** 상단 입력창(또는 우측 상단 링크 아이콘)에 URL을 붙여넣어 본문을 깔끔하게 클립합니다. |
| **YouTube** | 채널 URL 또는 피드를 **Sources**에 추가. 항목을 열면 재생 전 `i.ytimg.com`에서 썸네일을 불러오고 재생 클릭 시 `youtube-nocookie.com` 플레이어를 로드합니다. 자막은 InnerTube → 로컬 `yt-dlp` → 수동 SRT/VTT 3단계로 지원합니다. |
| **WeChat 공식 계정** | 단일 계정 RSS를 **Sources**에 추가하거나 개별 기사 URL을 **Today**에서 클립합니다. [수집 테스트 기록(중국어)](README.zh-CN.md#wechat-notes) |
| **Bilibili & X (선택)** | 선택형 보조 수집 서버를 통해 지원합니다. [수집 설정(중국어)](docs/collection-setup.md) · [X 설정(중국어)](docs/free-x-setup.md) |

모든 직접 요청은 공개 URL 검증과 크기·타임아웃 제한을 적용하며, 기사 본문 내 원격 이미지는 자동 로드하지 않습니다(YouTube 썸네일은 위 안내대로 `i.ytimg.com`에서 로드). [데이터 · 네트워크 · 비용 상세(영문)](docs/data-and-network.md)

## 나만의 AI 에이전트로 커스터마이징

코드베이스는 `src/core`(순수 엔진 및 저장소), `src/plugin`(Obsidian 호스트 연동), `src/ui`(워크벤치 및 몰입형 리더), `src/server`(선택형 보조 서버)로 명확히 분리되어 있습니다.

| 수정 대상 | 시작 파일 |
| --- | --- |
| 격리 풀 저장소 및 분할 지연 로딩 | [Pool storage](src/core/pool-storage.ts) · [Reading library](src/core/library.ts) · [Architecture](docs/architecture.md) |
| XML/HTML 파싱, 웹 클립, 전문 업그레이드 | [Direct XML](src/core/direct-xml.ts) · [Direct HTML](src/core/direct-html.ts) · [Clipper](src/core/direct-clipper.ts) · [Full-text](src/core/full-text.ts) |
| 몰입형 리더, W3C 하이라이트, YouTube 자막, AI 채팅 | [Immersive reader](src/ui/immersive-reader.ts) · [Annotations](src/core/annotations.ts) · [YouTube subtitles](src/core/youtube-subtitles.ts) · [Reader chat](src/core/reader-chat.ts) · [Model presets](src/core/model-presets.ts) |
| 정독 카드, 주제 Wiki 병합, Vault 쓰기 보호 | [Reading card](src/core/reading-card.ts) · [Wiki fusion](src/core/wiki-fusion.ts) · [Vault notes](src/core/vault-notes.ts) |
| Discover 2.0, GitHub 분석, 워크벤치 UI | [Discovery v2](src/core/discovery-v2.ts) · [GitHub teardown](src/core/github-teardown.ts) · [Workbench v2](src/ui/workbench-v2.ts) · [Plugin entry](src/plugin/main.ts) |

`npm run lint`로 Obsidian Scorecard 규정을, `npm run verify`로 타입 검사·테스트·빌드 전체를 검증합니다. 워크플로우 다이어그램은 `py -3 -X utf8 docs/workflow/generate.py --public`으로 재생성할 수 있습니다.

## 자격 증명 및 라이선스

API 키, 비공개 RSS URL, 선택형 서버 토큰은 로컬 설정에만 저장됩니다(선택형 GitHub PAT는 세션 메모리에만 유지되며 `data.json`에 기록되지 않습니다. OPML 내보내기에는 구독 URL이 그대로 포함되므로 공유 전 비공개 피드를 제거하세요). [데이터 및 네트워크 안내(영문)](docs/data-and-network.md)

Tidepool은 [MIT 라이선스](LICENSE)로 배포됩니다. 초기 수집·발견 아이디어는 Khazix의 [AIHOT](https://github.com/KKKKhazix/AIHOT)에서 영감을 얻었으며 선택형 Bilibili 경로에 RSSHub를 사용합니다. [AIHOT 참고 범위(중국어)](docs/aihot-reuse.md) · [서드파티 고지](THIRD_PARTY_NOTICES/)
