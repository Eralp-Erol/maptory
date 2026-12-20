// A small XML reader for KML: elements, attributes, text and CDATA. Comments, processing instructions and the
// doctype are skipped, and only the five predefined entities and numeric references are decoded, so a file can
// never pull in other content or expand into a huge string. Element names keep their local part (gx:Track → Track).
// The same code runs in the page and in tests.

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, name) => {
    if (name[0] !== "#") return ENTITIES[name.toLowerCase()] ?? match;
    const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}
const local = name => name.slice(name.indexOf(":") + 1);

export function parseXml(text) {
  const root = { name: "#document", attrs: {}, children: [] };
  const stack = [root];
  let at = 0;
  const fail = message => { throw Error("This is not a readable XML file: " + message + "."); };
  while (at < text.length) {
    const open = text.indexOf("<", at);
    const textEnd = open < 0 ? text.length : open;
    if (textEnd > at) {
      const chunk = text.slice(at, textEnd);
      if (chunk.trim()) stack.at(-1).children.push(decodeEntities(chunk));
    }
    if (open < 0) break;
    if (text.startsWith("<!--", open)) {
      const end = text.indexOf("-->", open + 4);
      if (end < 0) fail("a comment is not closed");
      at = end + 3;
    } else if (text.startsWith("<![CDATA[", open)) {
      const end = text.indexOf("]]>", open + 9);
      if (end < 0) fail("a CDATA section is not closed");
      stack.at(-1).children.push(text.slice(open + 9, end));
      at = end + 3;
    } else if (text.startsWith("<?", open)) {
      const end = text.indexOf("?>", open + 2);
      if (end < 0) fail("a declaration is not closed");
      at = end + 2;
    } else if (text.startsWith("<!", open)) {
      // A doctype, with or without an internal subset: skipped, never read.
      const bracket = text.indexOf("[", open), close = text.indexOf(">", open);
      if (close < 0) fail("a doctype is not closed");
      if (bracket >= 0 && bracket < close) {
        const end = text.indexOf("]>", bracket);
        if (end < 0) fail("a doctype is not closed");
        at = end + 2;
      } else at = close + 1;
    } else if (text[open + 1] === "/") {
      const end = text.indexOf(">", open);
      if (end < 0) fail("a closing tag is not finished");
      const name = local(text.slice(open + 2, end).trim());
      const node = stack.pop();
      if (!node || node === root || node.name !== name) fail(`</${name}> does not match its opening tag`);
      at = end + 1;
    } else {
      const tag = /^<([\w.:-]+)((?:\s+[\w.:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/.exec(text.slice(open, open + 4096));
      if (!tag) fail("a tag could not be read");
      const attrs = {};
      for (const [, name, double, single] of tag[2].matchAll(/([\w.:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g))
        attrs[local(name)] = decodeEntities(double ?? single);
      const node = { name: local(tag[1]), attrs, children: [] };
      stack.at(-1).children.push(node);
      if (!tag[3]) stack.push(node);
      at = open + tag[0].length;
    }
  }
  if (stack.length > 1) fail(`<${stack.at(-1).name}> is not closed`);
  const top = root.children.find(child => typeof child === "object");
  if (!top) fail("it has no elements");
  return top;
}

export const elements = (node, name) => node.children.filter(child => typeof child === "object" && (!name || child.name === name));
export const child = (node, name) => node.children.find(item => typeof item === "object" && item.name === name);
export const textOf = node => node ? node.children.map(item => typeof item === "string" ? item : textOf(item)).join("") : "";
