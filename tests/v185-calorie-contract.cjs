// Reverse only the pinned v185 changes before checking earlier release contracts.
const fs = require('node:fs'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const raw = fs.readFileSync('tests/v185-calorie-delta.json');
assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), '9b83f23ef718a4e70e7e9250cf939f4598fc5a4f0ec4496c8319bc255e44fe8f');
const changes = JSON.parse(raw);
function read(file) {
  let source = fs.readFileSync(file, 'utf8');
  for (const {before, after} of changes[file] || []) {
    assert(after.length);
    assert.equal(source.split(after).length - 1, 1, 'unique v185 calorie change');
    source = source.replace(after, before);
  }
  return source;
}
module.exports = {read};
