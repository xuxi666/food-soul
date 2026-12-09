/**
 * 解析"尚未写完"的 JSON。
 *
 * 模型流式输出时，缓冲区经常停在半个字符串、半个数组项或数字中间。
 * 这里只返回已经完整闭合的部分，未完成的值直接丢弃；调用方可以随
 * 新数据到达反复解析，再按字段路径去重，决定要向客户端推送哪些事件。
 *
 * 目的不是做通用 JSON 修复器，而是给生成结果页提供安全的部分数据：
 * 宁可晚一点显示，也不能把半截 JSON 当成真实菜名或食材。
 */

const INCOMPLETE = Symbol('incomplete');

function findObjectStart(text) {
  const source = String(text || '');
  const fence = source.indexOf('```');
  const start = source.indexOf('{', fence >= 0 ? fence + 3 : 0);
  return start;
}

function parseString(text, start) {
  let i = start + 1;
  let value = '';
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') return { value, next: i + 1 };
    if (ch === '\\') {
      const esc = text[i + 1];
      if (esc === undefined) return INCOMPLETE;
      if (esc === 'u') {
        const hex = text.slice(i + 2, i + 6);
        if (hex.length < 4) return INCOMPLETE;
        const code = Number.parseInt(hex, 16);
        if (!Number.isFinite(code)) return INCOMPLETE;
        value += String.fromCharCode(code);
        i += 6;
        continue;
      }
      const map = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
      value += map[esc] ?? esc;
      i += 2;
      continue;
    }
    value += ch;
    i += 1;
  }
  return INCOMPLETE;
}

function parseNumber(text, start) {
  let i = start;
  if (text[i] === '-') i += 1;
  while (i < text.length && /[0-9]/.test(text[i])) i += 1;
  if (text[i] === '.') {
    i += 1;
    while (i < text.length && /[0-9]/.test(text[i])) i += 1;
  }
  if (text[i] === 'e' || text[i] === 'E') {
    i += 1;
    if (text[i] === '+' || text[i] === '-') i += 1;
    while (i < text.length && /[0-9]/.test(text[i])) i += 1;
  }
  // 数字停在缓冲区末尾时可能还没写完，等下一块数据再定。
  if (i >= text.length) return INCOMPLETE;
  const raw = text.slice(start, i);
  const value = Number(raw);
  if (!Number.isFinite(value)) return INCOMPLETE;
  return { value, next: i };
}

function skipWhitespace(text, start) {
  let i = start;
  while (i < text.length && /\s/.test(text[i])) i += 1;
  return i;
}

function parseValue(text, start) {
  const i = skipWhitespace(text, start);
  const ch = text[i];
  if (ch === undefined) return INCOMPLETE;
  if (ch === '{') return parseObject(text, i);
  if (ch === '[') return parseArray(text, i);
  if (ch === '"') return parseString(text, i);
  if (ch === 't' && text.startsWith('true', i)) return { value: true, next: i + 4 };
  if (ch === 'f' && text.startsWith('false', i)) return { value: false, next: i + 5 };
  if (ch === 'n' && text.startsWith('null', i)) return { value: null, next: i + 4 };
  if (ch === '-' || /[0-9]/.test(ch)) return parseNumber(text, i);
  return INCOMPLETE;
}

function parseObject(text, start) {
  const value = {};
  let i = skipWhitespace(text, start + 1);
  if (text[i] === '}') return { value, next: i + 1 };
  while (i < text.length) {
    i = skipWhitespace(text, i);
    if (text[i] !== '"') return { value, next: i };
    const keyResult = parseString(text, i);
    if (keyResult === INCOMPLETE) return { value, next: text.length };
    i = skipWhitespace(text, keyResult.next);
    if (text[i] !== ':') return { value, next: i };
    i = skipWhitespace(text, i + 1);
    const result = parseValue(text, i);
    if (result === INCOMPLETE) return { value, next: text.length };
    value[keyResult.value] = result.value;
    i = skipWhitespace(text, result.next);
    if (text[i] === ',') {
      i += 1;
      continue;
    }
    if (text[i] === '}') return { value, next: i + 1 };
    // 对象尚未闭合：保留完整字段，等待下一块数据。
    return { value, next: i };
  }
  return { value, next: i };
}

function parseArray(text, start) {
  const value = [];
  let i = skipWhitespace(text, start + 1);
  if (text[i] === ']') return { value, next: i + 1 };
  while (i < text.length) {
    const result = parseValue(text, i);
    if (result === INCOMPLETE) return { value, next: text.length };
    value.push(result.value);
    i = skipWhitespace(text, result.next);
    if (text[i] === ',') {
      i += 1;
      continue;
    }
    if (text[i] === ']') return { value, next: i + 1 };
    return { value, next: i };
  }
  return { value, next: i };
}

/**
 * @param {string} text 模型已经输出的原始文本
 * @returns {object|null} 已经闭合的 JSON 部分；没有对象起点时返回 null
 */
export function parsePartialJson(text) {
  const start = findObjectStart(text);
  if (start < 0) return null;
  const result = parseValue(text, start);
  if (result === INCOMPLETE || !result.value || typeof result.value !== 'object') return null;
  return result.value;
}