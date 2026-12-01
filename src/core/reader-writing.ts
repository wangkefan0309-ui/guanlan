export function readerWriting(language: 'en' | 'zh') {
  return language === 'en'
    ? 'Write for a curious reader who is new to the topic. Start with the point. Use short sentences and one concrete example where it helps. Explain jargon the first time it appears. Mark what is your inference. Cut filler and repeat each idea only once.'
    : '写给刚接触这个话题的人。先说重点，用短句，有抽象概念就举个具体的例子。第一次用术语时用一句家常话解释。把材料写的和自己的推测说清楚。删掉套话，同一个意思只说一次。';
}
