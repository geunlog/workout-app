// Reverse only the pinned v187 Drive changes before checking prior release contracts.
const fs = require('node:fs'), assert = require('node:assert/strict'), crypto = require('node:crypto');
const raw = fs.readFileSync('tests/v187-drive-delta.json');
assert.equal(crypto.createHash('sha256').update(raw).digest('hex'), 'd63aa419ab6d7a61a58f9f893033a16d8602eb19b88f1f4c9d5ece982845d6a1');
const changes = JSON.parse(raw);
const pilotRaw = fs.readFileSync('tests/v188-drive-pilot-delta.json');
assert.equal(crypto.createHash('sha256').update(pilotRaw).digest('hex'), '264fd60d439a02946e31b86cfc1d17db469d89afa5605bfaa7f0f3744ced3f99');
const pilotChanges = JSON.parse(pilotRaw);
const etagRaw = fs.readFileSync('tests/v189-drive-etag-delta.json');
assert.equal(crypto.createHash('sha256').update(etagRaw).digest('hex'), '83b6fa83377a5809c14ed5b82fd5d0c8aef2ddea9fd0267ec04732a53cb47bd8');
const etagChanges = JSON.parse(etagRaw);
const ownerRaw = fs.readFileSync('tests/v190-drive-owner-delta.json');
assert.equal(crypto.createHash('sha256').update(ownerRaw).digest('hex'), 'd7620b0f2f464a0ec7e87d7c3abf9f22a01640e5fff8f6d972ff77ff2a02e579');
const ownerChanges = JSON.parse(ownerRaw);
const ownerUiRaw = fs.readFileSync('tests/v190-drive-owner-ui-delta.json');
assert.equal(crypto.createHash('sha256').update(ownerUiRaw).digest('hex'), 'd94fee5beef26216e41e80debf847a197ff891077b50591e8c1c5f92f9d9a05f');
const ownerUiChanges = JSON.parse(ownerUiRaw);
const reconnectRaw = fs.readFileSync('tests/v191-drive-reconnect-delta.json');
assert.equal(crypto.createHash('sha256').update(reconnectRaw).digest('hex'), '525b17e2400e7c07ac8ff661e3be5504bd01111c9eaf08ef23f05f9ef75fe832');
const reconnectChanges = JSON.parse(reconnectRaw);
const notesRaw = fs.readFileSync('tests/v192-drive-notes-delta.json');
assert.equal(crypto.createHash('sha256').update(notesRaw).digest('hex'), '7fdfff4451bcb137b8aef9f40d1abcae13f7e127007c994b287ec8c132499013');
const notesChanges = JSON.parse(notesRaw);
const simplifyRaw = fs.readFileSync('tests/v193-drive-simplify-delta.json');
assert.equal(crypto.createHash('sha256').update(simplifyRaw).digest('hex'), '05fdfd9fa44d6b958291a7145ab009574368fbc3460b58d2ce5b550bb310af81');
const simplifyChanges = JSON.parse(simplifyRaw);
const convenienceRaw = fs.readFileSync('tests/v194-drive-convenience-delta.json');
assert.equal(crypto.createHash('sha256').update(convenienceRaw).digest('hex'), '5517cf4b74b30f7b34e57beff83c718c1303bbb444863564966eaa8209f5a7ba');
const convenienceChanges = JSON.parse(convenienceRaw);
function read(file) {
  let source = fs.readFileSync(file, 'utf8');
  for (const {before, after} of [...(convenienceChanges[file] || []), ...(simplifyChanges[file] || []), ...(notesChanges[file] || []), ...(reconnectChanges[file] || []), ...(ownerUiChanges[file] || []), ...(ownerChanges[file] || []), ...(etagChanges[file] || []), ...(pilotChanges[file] || []), ...(changes[file] || [])]) {
    assert(after.length);
    assert.equal(source.split(after).length - 1, 1, 'unique pinned Drive change');
    source = source.replace(after, before);
  }
  return source;
}
module.exports = {read};
