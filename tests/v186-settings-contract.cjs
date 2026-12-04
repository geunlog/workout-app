// Reverse only the pinned v186 settings changes before checking earlier release contracts.
const fs = require('node:fs'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const raw = fs.readFileSync('tests/v186-settings-delta.json');
assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), 'b42e2e015c12b74e05dc786c04c02faaf29f132f90e249013858a07b090e98a5');
const changes = JSON.parse(raw);
function read(file) {
  let source = fs.readFileSync(file, 'utf8');
  for (const {before, after} of changes[file] || []) {
    assert(after.length);
    assert.equal(source.split(after).length - 1, 1, 'unique v186 settings change');
    source = source.replace(after, before);
  }
  return source;
}
module.exports = {read};
