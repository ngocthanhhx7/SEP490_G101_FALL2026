import { fallback, topics } from './support-knowledge.js';

const entries = Object.entries(topics);
const vocabulary = new Set(entries.flatMap(([, { phrases }]) => phrases.join(' ').split(' ')));
const followUp = /^(con |the |vay )?(thi sao|lam sao|nhu the nao|o dau|o muc nao|xem o dau|xem tiep|tiep theo)( vay| a)?$/;

function normalize(message) {
  return message.normalize('NFKD').toLowerCase().replace(/\p{M}/gu, '').replaceAll('đ', 'd')
    .replace(/[^a-z ]/g, ' ').replace(/ +/g, ' ').trim();
}

function matchTopic(message) {
  const padded = ' ' + message + ' ';
  let score = 0;
  let matched = [];
  for (const [id, { phrases }] of entries) {
    const found = phrases.filter(phrase => padded.includes(' ' + phrase + ' '));
    if (id === 'health' && found.length) return id;
    const weight = found.reduce((total, phrase) => total + phrase.split(' ').length, 0);
    if (weight > score) {
      score = weight;
      matched = [id];
    } else if (weight && weight === score) matched.push(id);
  }
  return matched.length === 1 ? matched[0] : null;
}

export function createSupportChat({ classify, directory }) {
  return async ({ message, previousTopic, useAi }) => {
    const normalized = normalize(message);
    const validPrevious = Object.hasOwn(topics, previousTopic) ? previousTopic : null;
    const keywords = normalized.split(' ').filter(word => vocabulary.has(word)).slice(0, 40);
    const continuing = validPrevious && followUp.test(normalized);
    const topic = (continuing && validPrevious) || matchTopic(normalized)
      || (useAi && keywords.length >= 2 ? await classify?.(keywords, validPrevious) : null);
    const selected = Object.hasOwn(topics, topic) ? topic : null;
    const answer = selected ? topics[selected] : fallback;
    const branches = selected === 'location' ? (await directory.readPublic()).branches : [];
    const text = selected === 'location' && !branches.length
      ? 'Địa chỉ cửa hàng chưa được công bố. Bạn có thể gửi lời nhắn cho đội hỗ trợ để hỏi nơi mua hàng hoặc đăng ký dịch vụ trực tiếp.'
      : continuing && answer.link
        ? 'Bạn có thể mở mục bên dưới để tiếp tục về chủ đề này.'
        : answer.text;
    const details = branches.length
      ? branches.map(({ name, address, hours }) => ({ name, address, hours }))
      : [];
    return { topic: selected, title: answer.title, text, note: answer.note, details,
      actions: answer.link ? [{ href: answer.link[0], label: answer.link[1] }] : [] };
  };
}
