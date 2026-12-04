import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeStoreForTests, getDb, initStore, recordPartnerTransaction, saveDb } from './store';

test('SQLite WAL store persists mutations and partner transactions across reload', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'klyo-db-'));
  const dbPath = path.join(tmpDir, 'test-panel.db');

  initStore(dbPath);
  const db1 = getDb();
  assert.ok(db1.nodes.length >= 3);
  assert.ok(db1.codes.some((c) => c.code === 'KLYO-94F2-88C1'));

  const partner = db1.partners[0];
  const initialBalance = partner.walletBalanceXaf;
  partner.walletBalanceXaf += 25_000;
  recordPartnerTransaction({
    id: 'ptx_unit_1',
    partnerId: partner.id,
    partnerName: partner.name,
    type: 'credit',
    amountXaf: 25_000,
    balanceAfterXaf: partner.walletBalanceXaf,
    reference: 'TEST-TOPUP',
    note: 'Recharge test',
    createdAt: new Date().toISOString(),
  });
  saveDb();

  // Reopen fresh SQLite instance to verify durable persistence
  closeStoreForTests();
  initStore(dbPath);
  const db2 = getDb();
  assert.equal(db2.partners[0].walletBalanceXaf, initialBalance + 25_000);
  assert.ok(db2.partnerTransactions.some((t) => t.id === 'ptx_unit_1'));

  closeStoreForTests();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
