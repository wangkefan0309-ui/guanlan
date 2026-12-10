"""Draw the Tidepool v1.0.0 reading workflow for the six project READMEs."""

from html import escape


OVERVIEWS = {
    'zh-CN': (
        '潮池 v1.0 · 从信息流入池到 5% 沉淀入库',
        ('直接订阅', 'RSS · YouTube · 播客 · 公众号', '纯插件同步，默认零后台'),
        ('剪藏与导入', '粘贴任意网页链接抓全文', '或导入 MD / SRT / VTT'),
        ('发现与源码拆解', '每日跨界精选，与基于真实', '源码树的 GitHub 拆解'),
        ('独立信息池 · 沉浸阅读器（不污染 Vault）', '正文留在插件隔离池，不往笔记树灌噪音', '支持划词高亮、边注、一键抓全文与多模型伴读'),
        ('可选 · 伴侣采集服务', '仅需后台常驻或旧版通道', '按需在高级设置中开启'),
        ('整理入库 · 5% 精华沉淀', '一键生成干净 Markdown 精读卡、融入主题 Wiki', '或开放交接给 Claudian / 任意外部 Agent'),
        ('你的 Obsidian 笔记库', '只留原生双链笔记', '与可追溯 YAML 来源'),
    ),
    'en': (
        'Tidepool v1.0 · From Isolated Pool to Clean Vault Notes',
        ('Direct Subscriptions', 'RSS, YouTube, podcasts & feeds', 'Synced in-plugin, zero backend'),
        ('Clip & Import', 'Paste any article URL for full text', 'or import MD, SRT, or VTT'),
        ('Discover & Teardowns', 'Cross-domain AI picks plus', 'source-grounded GitHub teardowns'),
        ('Isolated Reading Pool · Immersive Reader', 'Raw feeds stay outside your Obsidian note tree.', 'Highlight, annotate, fetch full text & chat with AI.'),
        ('Optional Companion', 'Only if you need unattended', 'background polling or X'),
        ('Distill the 5% That Lasts', 'Generate clean Markdown reading cards & topic Wiki,', 'or hand off to Claudian and any external AI agent.'),
        ('Your Obsidian Vault', 'Clean Markdown notes', 'with YAML provenance'),
    ),
    'ja': (
        'Tidepool v1.0 · 隔離プールから厳選ノートへ',
        ('直接購読', 'RSS・YouTube・ポッドキャスト', 'プラグイン単体で同期・バックエンド不要'),
        ('クリップと取り込み', '記事 URL から全文を抽出', 'MD / SRT / VTT の取り込みにも対応'),
        ('発見とソース解析', '分野横断のおすすめと、', '実コードに基づく GitHub 解説'),
        ('独立した読書プール・集中リーダー（Vault を汚さない）', '未整理の記事はプラグイン専用プールに隔離。', 'ハイライト、メモ、全文取得、AI 伴走読書に対応'),
        ('任意 · 補助収集サービス', '常駐収集や旧環境互換が', '必要な場合のみ有効化'),
        ('価値ある 5% を厳選して出力', '精読カード生成・テーマ Wiki 統合、', 'または Claudian や外部 AI エージェントへ引き継ぎ'),
        ('あなたの Obsidian Vault', '純粋な Markdown ノートと', 'YAML 出典情報のみ'),
    ),
    'zh-TW': (
        '潮池 v1.0 · 從資訊流入池到 5% 沉澱入庫',
        ('直接訂閱', 'RSS · YouTube · Podcast · 公眾號', '純外掛同步，預設免後端'),
        ('剪藏與匯入', '貼上任意網頁連結擷取全文', '或匯入 MD / SRT / VTT'),
        ('發現與原始碼拆解', '每日跨界精選，與基於真實', '原始碼樹的 GitHub 拆解'),
        ('獨立資訊池 · 沉浸閱讀器（不污染 Vault）', '原文留在外掛隔離池，不向筆記目錄灌入雜訊', '支援劃詞重點、邊註、一鍵擷取全文與多模型伴讀'),
        ('可選 · 伴侶採集服務', '僅需背景常駐或舊版通道時', '按需於進階設定中啟用'),
        ('整理入庫 · 5% 精華沉澱', '一鍵產生乾淨 Markdown 精讀卡、融入主題 Wiki', '或開放交接給 Claudian / 任意外部 Agent'),
        ('你的 Obsidian 筆記庫', '只保留原生雙鏈筆記', '與可追溯 YAML 來源'),
    ),
    'ko': (
        'Tidepool v1.0 · 격리 풀에서 정선된 Vault 노트까지',
        ('직접 구독', 'RSS · YouTube · 팟캐스트', '백엔드 없이 플러그인 단독 동기화'),
        ('웹 클립 & 가져오기', '기사 URL로 본문 전체 추출', '로컬 MD / SRT / VTT 지원'),
        ('발견 & GitHub 분석', '분야를 넘나드는 AI 추천과', '실제 소스 기반 GitHub 심층 분석'),
        ('격리된 읽기 풀 · 몰입형 리더 (Vault 오염 없음)', '원본 피드는 플러그인 전용 풀에 보관되어 노트가 깔끔합니다.', '하이라이트, 여백 메모, 원클릭 전문 추출, AI 동반 읽기 지원'),
        ('선택 · 보조 수집 서버', '백그라운드 상시 수집이나', '구버전 워크플로우가 필요할 때만'),
        ('오래 남을 5%만 지식화', '깔끔한 Markdown 정독 카드·주제 Wiki 병합,', '또는 Claudian·외부 AI 에이전트로 자유롭게 전달'),
        ('나의 Obsidian Vault', '순수 Markdown 노트와', 'YAML 출처 메타데이터만'),
    ),
    'de': (
        'Tidepool v1.0 · Vom isolierten Pool zu klaren Vault-Notizen',
        ('Direkte Abos', 'RSS, YouTube, Podcasts & Feeds', 'Rein im Plugin, ohne Backend'),
        ('Clippen & Import', 'Web-URLs als Volltext sichern', 'oder MD, SRT und VTT importieren'),
        ('Entdecken & Code-Analyse', 'Themenübergreifende Picks plus', 'quellcodebasierte GitHub-Analysen'),
        ('Isolierter Lesepool · Immersiver Reader', 'Roh-Feeds bleiben außerhalb deines Obsidian-Notizbaums.', 'Markieren, annotieren, Volltext laden & mit KI lesen.'),
        ('Optionaler Companion', 'Nur bei dauerhaftem Polling', 'im Hintergrund oder X nötig'),
        ('Nur die wertvollsten 5 % übernehmen', 'Saubere Markdown-Lesekarten & Themen-Wiki erzeugen,', 'oder an Claudian und beliebige KI-Agenten übergeben.'),
        ('Dein Obsidian-Vault', 'Reines Markdown', 'mit YAML-Quellennachweis'),
    ),
}


def card(x, y, width, height, fill, accent, words):
    title, *detail = map(escape, words)
    lines = [
        f'<rect x="{x}" y="{y}" width="{width}" height="{height}" rx="12" fill="{fill}" stroke="{accent}" stroke-opacity=".45"/>',
        f'<text x="{x + 16}" y="{y + 28}" fill="{accent}" font-size="18.5" font-weight="700">{title}</text>',
    ]
    lines.extend(
        f'<text x="{x + 16}" y="{y + 52 + index * 19}" fill="#374753" font-size="13.8">{line}</text>'
        for index, line in enumerate(detail)
    )
    return ''.join(lines)


def render_overview(words):
    heading, subscriptions, manual, discover, pool, companion, distill, vault = words
    heading = escape(heading)
    return '\n'.join([
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 880 476" role="img" aria-labelledby="workflow-title" font-family="system-ui, Microsoft YaHei, Microsoft JhengHei, Meiryo, Malgun Gothic, sans-serif">',
        f'<title id="workflow-title">{heading}</title>',
        '<defs><marker id="tip" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="8" markerHeight="8" orient="auto"><path d="M 1 1 L 11 6 L 1 11" fill="none" stroke="#537279" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>',
        '<rect x="1" y="1" width="878" height="474" rx="18" fill="#f7fafa" stroke="#cfe0e2"/>',
        f'<text x="27" y="43" fill="#17343b" font-size="24" font-weight="750">{heading}</text>',
        '<g fill="none" stroke="#537279" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">',
        '<path d="M 155 159 V 188 H 725 V 159 M 440 159 V 188"/>',
        '<path d="M 310 188 V 222" marker-end="url(#tip)"/>',
        '<path d="M 594 268 H 572" stroke-dasharray="5 4" marker-end="url(#tip)"/>',
        '<path d="M 230 315 V 356" marker-end="url(#tip)"/>',
        '<path d="M 546 402 H 594" marker-end="url(#tip)"/>',
        '</g>',
        card(26, 70, 258, 89, '#fff', '#22615c', subscriptions),
        card(311, 70, 258, 89, '#fff', '#22615c', manual),
        card(596, 70, 258, 89, '#fff', '#5a3d85', discover),
        card(26, 222, 544, 93, '#e6f3f2', '#1d5457', pool),
        card(596, 222, 258, 93, '#f6f7f9', '#5a6b75', companion),
        card(26, 356, 520, 92, '#fff7e8', '#7a5118', distill),
        card(596, 356, 258, 92, '#e6effb', '#234c78', vault),
        '</svg>',
        '',
    ])


def write_readme_overviews(workflow_dir):
    for language, words in OVERVIEWS.items():
        output = workflow_dir / 'public' / language
        output.mkdir(parents=True, exist_ok=True)
        (output / 'readme-overview.svg').write_text(render_overview(words), encoding='utf-8')
