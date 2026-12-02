"""Draw the 0.24.0 reading workflow for the three project READMEs."""

from html import escape


OVERVIEWS = {
    'zh-CN': (
        '从发现到阅读',
        ('固定订阅', '材料服务检查更新', '再同步到 Obsidian'),
        ('远眺', '收录想保留的推荐'),
        ('手动添加', '粘贴文章链接，或导入本地文件'),
        ('资料库', '读已存正文或打开原文，记下读到哪里'),
        ('见微', '单独生成每日项目拆解', '使用材料服务和模型'),
        ('可选 · 交给 Claudian', '先讨论再确认写入，或直接归纳'),
        ('知识库（Wiki）', '读者稿、引用和主题链接'),
    ),
    'en': (
        'From discovery to reading',
        ('Subscriptions', 'Material service checks updates', 'Obsidian syncs the results'),
        ('Discover', 'Save a pick you want to keep'),
        ('Add material', 'Paste a link or import a local file'),
        ('Library', 'Read the saved text or open the original. Keep your place.'),
        ('Project Lens', 'A separate daily project report', 'Uses the service and a model'),
        ('Optional · Send to Claudian', 'Discuss and choose what to save, or write directly'),
        ('Wiki', 'Reader note, evidence and topic links'),
    ),
    'ja': (
        '記事を見つけて読むまで',
        ('購読', '収集サービスが新着を取得し', 'Obsidian が同期'),
        ('Discover', '気になる候補を保存'),
        ('資料を追加', 'リンクを貼るか、', 'ファイルを取り込む'),
        ('Library', '保存した本文や原文を読み、続きの位置を記録'),
        ('Project Lens', '一日一つの制作事例を解説', '収集サービスとモデルを使用'),
        ('任意 · Claudian に引き継ぐ', '相談してから保存するか、そのまままとめる'),
        ('Wiki', '読者向けノート、引用、テーマへのリンク'),
    ),
}


def card(x, y, width, height, fill, accent, words):
    title, *detail = map(escape, words)
    lines = [
        f'<rect x="{x}" y="{y}" width="{width}" height="{height}" rx="12" fill="{fill}" stroke="{accent}" stroke-opacity=".45"/>',
        f'<text x="{x + 16}" y="{y + 28}" fill="{accent}" font-size="19" font-weight="700">{title}</text>',
    ]
    lines.extend(
        f'<text x="{x + 16}" y="{y + 52 + index * 19}" fill="#374753" font-size="14.5">{line}</text>'
        for index, line in enumerate(detail)
    )
    return ''.join(lines)


def render_overview(words):
    heading, subscriptions, discover, manual, library, project, handoff, wiki = words
    heading = escape(heading)
    return '\n'.join([
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 852 464" role="img" aria-labelledby="workflow-title" font-family="system-ui, Microsoft YaHei, Meiryo, sans-serif">',
        f'<title id="workflow-title">{heading}</title>',
        '<defs><marker id="tip" viewBox="0 0 12 12" refX="11" refY="6" markerWidth="8" markerHeight="8" orient="auto"><path d="M 1 1 L 11 6 L 1 11" fill="none" stroke="#627785" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></marker></defs>',
        '<rect x="1" y="1" width="850" height="462" rx="18" fill="#f7f9fb" stroke="#d4dfe7"/>',
        f'<text x="27" y="43" fill="#1e3341" font-size="25" font-weight="750">{heading}</text>',
        '<g fill="none" stroke="#627785" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">',
        '<path d="M 150 159 V 188 H 702 V 159 M 426 159 V 188"/>',
        '<path d="M 292 188 V 222" marker-end="url(#tip)"/>',
        '<path d="M 212 315 V 353" marker-end="url(#tip)"/>',
        '<path d="M 398 395 H 451" marker-end="url(#tip)"/>',
        '</g>',
        card(26, 70, 248, 89, '#fff', '#27614e', subscriptions),
        card(302, 70, 248, 89, '#fff', '#27614e', discover),
        card(578, 70, 248, 89, '#fff', '#27614e', manual),
        card(26, 222, 532, 93, '#e5f0fb', '#244e75', library),
        card(578, 222, 248, 93, '#f1eafb', '#57347c', project),
        card(26, 353, 372, 83, '#fff6e6', '#68481b', handoff),
        card(451, 353, 375, 83, '#e5f0fb', '#244e75', wiki),
        '</svg>',
        '',
    ])


def write_readme_overviews(workflow_dir):
    for language, words in OVERVIEWS.items():
        output = workflow_dir / 'public' / language
        output.mkdir(parents=True, exist_ok=True)
        (output / 'readme-overview.svg').write_text(render_overview(words), encoding='utf-8')
