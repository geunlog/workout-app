// Reverse only the pinned v186 settings changes before checking earlier release contracts.
const fs = require('node:fs'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const raw = fs.readFileSync('tests/v186-settings-delta.json');
assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), '04aee6c30bec1f1253d48971ea5bf8ff8d2f2eb4ba7b68e79b484ba2f88e054e');
const changes = JSON.parse(raw);
function read(file) {
  let source = require('./v187-drive-contract.cjs').read(file);
  for (const {before, after} of changes[file] || []) {
    assert(after.length);
    assert.equal(source.split(after).length - 1, 1, 'unique v186 settings change');
    source = source.replace(after, before);
  }
  return source;
}
module.exports = {read};
