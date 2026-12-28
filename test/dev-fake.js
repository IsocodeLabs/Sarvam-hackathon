// Plays the whole app offline: a fake Sarvam, a fresh temporary database, no key and no cost.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { start } from '../server/index.js';
import { startFakeSarvam } from './fake-sarvam.js';

const fake = await startFakeSarvam();
process.env.SARVAM_BASE_URL = fake.url;
process.env.SARVAM_API_KEY = 'fake';
process.env.DAILY_SPEND_CAP_INR = '1000000'; // nothing here costs anything
const { url } = await start({ port: Number(process.env.PORT) || 3000, dataDir: mkdtempSync(join(tmpdir(), 'adhoori-dev-')) });
console.log(`Adhoori with a fake Sarvam is open at ${url}`);
