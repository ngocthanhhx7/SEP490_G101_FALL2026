import { fallback, topics } from './support-knowledge.js';
import { answerConversation, answerFollowUp } from './support-conversation.js';
import { answerServiceCatalog, asksForServiceCatalog } from './support-service-catalog.js';

const entries = Object.entries(topics);
const vocabulary = new Set([
  ...entries.flatMap(([, { phrases }]) => phrases.join(' ').split(' ')),
  // Product vocabulary also helps classify questions phrased without a full FAQ match.
  'ban', 'day', 'cun', 'vong', 'co', 'deo', 'pate', 'dem', 'long'
]);
const followUp = /^(?:(?:con |the |vay )?(?:thi sao|lam sao|nhu the nao|o dau|o muc nao|xem o dau|xem tiep|tiep theo))(?: (?:vay|a|nhi|nao))?$/;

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

export function createSupportChat({ classify, directory, readCatalog }) {
  return async ({ message, previousTopic, useAi }) => {
    const normalized = normalize(message);
    const validPrevious = Object.hasOwn(topics, previousTopic) ? previousTopic : null;
    const contextualReply = answerFollowUp(normalized, validPrevious);
    const continuing = validPrevious && (contextualReply || followUp.test(normalized));
    const matched = matchTopic(normalized);
    const localTopic = matched === 'health' ? matched
      : (continuing ? validPrevious : null) || (asksForServiceCatalog(normalized, validPrevious) ? 'services' : matched);
    // Prefer concrete service intent when a greeting opens a substantive question.
    const conversational = localTopic ? null : answerConversation(normalized);
    const keywords = normalize(message.replace(/https?:\/\/\S+|[^\s@]+@[^\s@]+/gi, ' '))
      .split(' ').filter(word => vocabulary.has(word)).slice(0, 40);
    const topic = localTopic || (!conversational && useAi && keywords.length >= 2
      ? await classify?.(keywords, validPrevious) : null);
    // Keep explicit accessory shopping requests useful when classification is unavailable.
    const accessoryRequest = /\b(?:mua|ban)\b/.test(normalized)
      && /\b(?:day de dat (?:cun|cho|meo)|vong de deo co)\b/.test(normalized);
    const selected = Object.hasOwn(topics, topic) ? topic : (accessoryRequest ? 'products' : null);
    if (selected === 'services') return answerServiceCatalog(readCatalog, normalized);
    const answer = selected ? topics[selected] : conversational || fallback;
    const branches = selected === 'location' ? (await directory.readPublic()).branches : [];
    const text = selected === 'location' && !branches.length
      ? 'Địa chỉ cửa hàng chưa được công bố. Bạn có thể gửi lời nhắn cho đội hỗ trợ để hỏi nơi mua hàng hoặc đăng ký dịch vụ trực tiếp.'
      : contextualReply || answer.text;
    const details = branches.length
      ? branches.map(({ name, address, hours }) => ({ name, address, hours }))
      : [];
    return { topic: selected, title: answer.title, text, note: answer.note, details,
      actions: answer.link ? [{ href: answer.link[0], label: answer.link[1] }] : [] };
  };
}
