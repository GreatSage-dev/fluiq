#!/usr/bin/env node
import fs from 'node:fs';

const BANNED = [
  'seamless', 'seamlessly', 'robust', 'revolutionize', 'revolutionary',
  'empower', 'empowering', 'leverage', 'leveraging', 'orchestrate',
  'trustless', 'cutting-edge', 'next-gen', 'next-generation', 'game-changer',
  'game-changing', 'synergy', 'paradigm', 'holistic', 'hyper-scalable',
  'democratize', 'unleash', 'transformative', 'state-of-the-art',
];

const target = process.argv[2] || 'README.md';
const raw = fs.readFileSync(target, 'utf8');
// Check hero copy above "## Technical Architecture" (<= 300 words, zero slop)
const hero = raw.split(/##\s+Technical Architecture/i)[0]
  .replace(/```[\s\S]*?```/g, ' ')
  .replace(/\[!\[[^\]]*\]\([^)]*\)\]\([^)]*\)/g, ' ')
  .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ');

const words = hero.trim().split(/\s+/).filter(Boolean);
const lower = hero.toLowerCase();
const hits = BANNED.filter((w) => new RegExp(`\\b${w}\\b`, 'i').test(lower));

if (hits.length > 0) {
  console.error(`check:words FAIL — banned buzzwords in ${target}: ${hits.join(', ')}`);
  process.exit(1);
}
if (words.length > 300) {
  console.error(`check:words FAIL — hero section is ${words.length} words (max 300)`);
  process.exit(1);
}
console.log(`check:words PASS (${words.length}/300 words, 0 banned buzzwords)`);
