// Reverse only the pinned v187 Drive changes before checking prior release contracts.
const fs = require('node:fs'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const raw = fs.readFileSync('tests/v187-drive-delta.json');
assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), 'c3d75312b417360ae805ecdeb3d7562bb56d85e53aac3776971a72a0b9d3dea3');
const changes = JSON.parse(raw);
function read(file) {
  let source = fs.readFileSync(file, 'utf8');
  for (const {before, after} of changes[file] || []) {
    assert(after.length);
    assert.equal(source.split(after).length - 1, 1, 'unique v187 Drive change');
    source = source.replace(after, before);
  }
  return source;
}
module.exports = {read};
