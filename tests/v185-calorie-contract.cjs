// Reverse only the pinned v185 changes before checking earlier release contracts.
const fs = require('node:fs'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const raw = fs.readFileSync('tests/v185-calorie-delta.json');
assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), '712beaebf192235424c328642e405d3c401e7d55fb8a87e315a4f07965b93b53');
const changes = JSON.parse(raw);
function read(file) {
  let source = require('./v186-settings-contract.cjs').read(file);
  for (const {before, after} of changes[file] || []) {
    assert(after.length);
    assert.equal(source.split(after).length - 1, 1, 'unique v185 calorie change');
    source = source.replace(after, before);
  }
  return source;
}
module.exports = {read};
