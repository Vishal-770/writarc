#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { compile } from './index.js';

function jsonReplacer(_k: string, v: unknown) {
  return typeof v === 'bigint' ? v.toString() : v;
}

function parseArg(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return undefined;
  return process.argv[idx + 1];
}

function main() {
  const cmd = process.argv[2];
  if (cmd === 'compile') {
    const inputPath = parseArg('--input');
    const outRoot = parseArg('--out') ?? 'artifacts';
    if (!inputPath) {
      console.error('Usage: compile --input <policy.json> [--out <dir>]');
      process.exit(1);
    }
    const raw = JSON.parse(fs.readFileSync(path.resolve(inputPath), 'utf8'));
    const result = compile(raw);
    if (!result.ok) {
      console.error('Compilation failed:');
      console.error(JSON.stringify(result.diagnostics, null, 2));
      process.exit(1);
    }
    const { value } = result;
    const outDir = path.resolve(outRoot, value.policyHash);
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'source.json'), JSON.stringify(value.source, jsonReplacer, 2));
    fs.writeFileSync(path.join(outDir, 'normalized-ir.json'), JSON.stringify(value.ir, jsonReplacer, 2));
    fs.writeFileSync(path.join(outDir, 'execution-plan.json'), JSON.stringify(value.executionPlan, jsonReplacer, 2));
    fs.writeFileSync(path.join(outDir, 'policy.json'), JSON.stringify(value.canonicalPolicy, jsonReplacer, 2));
    fs.writeFileSync(path.join(outDir, 'policy.abi.hex'), value.policyAbiHex + '\n');
    fs.writeFileSync(path.join(outDir, 'policy-hash.txt'), value.policyHash + '\n');
    fs.writeFileSync(path.join(outDir, 'permission-manifest.json'), JSON.stringify(value.permissionManifest, jsonReplacer, 2));
    fs.writeFileSync(path.join(outDir, 'diagnostics.json'), JSON.stringify(value.diagnostics, jsonReplacer, 2));
    fs.writeFileSync(path.join(outDir, 'explain.md'), value.explainReport);
    console.log(`Compiled OK -> ${outDir}`);
    console.log(`policyHash: ${value.policyHash}`);
    console.log(`semanticGraphHash: ${value.semanticGraphHash}`);
    return;
  }

  if (cmd === 'explain') {
    const artifactDir = parseArg('--artifact');
    if (!artifactDir) {
      console.error('Usage: explain --artifact <artifacts/<policyHash>>');
      process.exit(1);
    }
    const explainPath = path.resolve(artifactDir, 'explain.md');
    console.log(fs.readFileSync(explainPath, 'utf8'));
    return;
  }

  console.error('Unknown command. Supported: compile, explain');
  process.exit(1);
}

main();
