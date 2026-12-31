'use strict';

const {SaxesParser} = require('saxes');

// Small strict tree used for project descriptors; callers enforce file-size limits.
function parseXml(text) {
  const parser = new SaxesParser({xmlns: true});
  const root = {name: '#document', attrs: {}, children: [], text: ''};
  const stack = [root];
  parser.on('opentag', tag => {
    const attrs = {};
    for (const [key, value] of Object.entries(tag.attributes || {})) {
      attrs[key] = value && typeof value === 'object' && 'value' in value ? value.value : value;
    }
    const node = {name: tag.local || tag.name, attrs, children: [], text: ''};
    stack[stack.length - 1].children.push(node);
    stack.push(node);
  });
  parser.on('text', value => { stack[stack.length - 1].text += value; });
  parser.on('cdata', value => { stack[stack.length - 1].text += value; });
  parser.on('closetag', () => { if (stack.length > 1) stack.pop(); });
  parser.write(text).close();
  return root;
}

function child(node, name) {
  return node && node.children.find(n => n.name === name);
}

function children(node, name) {
  return node ? node.children.filter(n => n.name === name) : [];
}

function text(node) {
  return node ? node.text.trim() : '';
}

module.exports = {parseXml, child, children, text};
