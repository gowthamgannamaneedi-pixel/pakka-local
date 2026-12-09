// A rider who signed up without a name has it only on the application (legal_name); every screen reads the account name,
// so a blank account name is filled from the full name (never overwriting a name the account already has).
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/index.js';
import { migrations } from '../src/db/migrations.js';

const db = openDb(':memory:');
const user = (phone, name) => db.prepare("INSERT INTO users (role,phone,name) VALUES ('rider',?,?)").run(phone, name).lastInsertRowid;
const nameOf = (id) => db.prepare('SELECT name FROM users WHERE id=?').pluck().get(id);

test('blank account name is filled when the rider saves their full name', () => {
  const id = user('+919711100001', '');
  db.prepare("INSERT INTO riders (user_id,verification_status) VALUES (?,'draft')").run(id);
  assert.equal(nameOf(id), '');
  db.prepare("UPDATE riders SET legal_name='Ravi Kumar' WHERE user_id=?").run(id);
  assert.equal(nameOf(id), 'Ravi Kumar');
});

test('a full name present when the rider row is created fills a blank name too', () => {
  const id = user('+919711100002', '  ');
  db.prepare("INSERT INTO riders (user_id,verification_status,legal_name) VALUES (?,'draft',' Sita Devi ')").run(id);
  assert.equal(nameOf(id), 'Sita Devi');
});

test('an existing account name is never overwritten', () => {
  const id = user('+919711100003', 'Raju');
  db.prepare("INSERT INTO riders (user_id,verification_status,legal_name) VALUES (?,'draft','Raju Varma')").run(id);
  db.prepare("UPDATE riders SET legal_name='Raju V' WHERE user_id=?").run(id);
  assert.equal(nameOf(id), 'Raju');
});

test('a blank full name leaves the account name as it was', () => {
  const id = user('+919711100004', '');
  db.prepare("INSERT INTO riders (user_id,verification_status) VALUES (?,'draft')").run(id);
  db.prepare("UPDATE riders SET legal_name='' WHERE user_id=?").run(id);
  assert.equal(nameOf(id), '');
});

test('riders already on the site with a blank name get their full name once (the migration fill)', () => {
  db.exec('DROP TRIGGER trg_rider_name_fill_ins; DROP TRIGGER trg_rider_name_fill_upd;');   // the state before this change
  const a = user('+919711100005', ''), b = user('+919711100006', 'Kept'), c = user('+919711100007', '');
  db.prepare("INSERT INTO riders (user_id,verification_status,legal_name) VALUES (?,'approved','Anil Rao'),(?,'approved','Other'),(?,'draft',NULL)").run(a, b, c);
  assert.equal(nameOf(a), '');
  db.exec(migrations.find((m) => m.id === 'p48_001_rider_account_name').sql);
  assert.deepEqual([nameOf(a), nameOf(b), nameOf(c)], ['Anil Rao', 'Kept', '']);
});
