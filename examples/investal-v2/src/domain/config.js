// Investal v2 settings: only what the ported domain modules read.
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
export const HOME = process.env.INVESTAL_HOME || path.join(os.homedir(), '.investal-v2');
export const config = {
  home: HOME,
  db: process.env.INVESTAL_DB || ':memory:',
  startingCash: 1_000_000,
  secretKey: process.env.INVESTAL_SECRET || crypto.randomBytes(32).toString('hex'),
};
