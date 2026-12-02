#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const failures = [];
const checks = [];

function pass(label) {
  checks.push(label);
  console.log('PASS  ' + label);
}

function fail(label, error) {
  failures.push({ label, error: String(error && error.message ? error.message : error) });
  console.error('FAIL  ' + label + ': ' + failures[failures.length - 1].error);
}

function readProjectFile(relativePath) {
  const fullPath = path.join(ROOT, relativePath);
  if (!fs.existsSync(fullPath)) throw new Error('Required file not found: ' + relativePath);
  return fs.readFileSync(fullPath, 'utf8');
}

function checkJavaScript(source, filename, label) {
  try {
    new vm.Script(source, { filename });
    pass(label);
  } catch (error) {
    fail(label, error);
  }
}

let backend = '';
let html = '';

try {
  backend = readProjectFile('Code.gs');
  checkJavaScript(backend, 'Code.gs', 'Apps Script backend syntax');
} catch (error) {
  fail('Apps Script backend syntax', error);
}

try {
  html = readProjectFile('Index.html');
  const scriptTags = [...html.matchAll(/<script\\b([^>]*)>([\\s\\S]*?)<\\/script\\s*>/gi)];
  const inlineScripts = scriptTags.filter((match) => {
    const attributes = match[1] || '';
    const type = (attributes.match(/\\btype\\s*=\\s*["']([^"']+)["']/i) || [])[1] || 'text/javascript';
    return !/\\bsrc\\s*=/i.test(attributes) &&
      /^(text|application)\\/(javascript|ecmascript)$/i.test(type.trim());
  });

  if (inlineScripts.length === 0) {
    throw new Error('No inline JavaScript block found in Index.html.');
  }

  inlineScripts.forEach((match, index) => {
    checkJavaScript(match[2], 'Index.html:inline-script-' + (index + 1), 'Index.html inline JavaScript #' + (index + 1));
  });
} catch (error) {
  fail('Index.html inline JavaScript extraction', error);
}

try {
  const manifest = JSON.parse(readProjectFile('appsscript.json'));
  if (manifest.runtimeVersion !== 'V8') throw new Error('Apps Script runtime must be V8.');
  pass('Apps Script manifest JSON and V8 runtime');
} catch (error) {
  fail('Apps Script manifest', error);
}

if (backend && html) {
  const endpoints = [
    'getDashboardData',
    'getMapSegmentData',
    'getMonthlyVisitTrendSegmentData',
    'getVisitMatrixSummarySegmentData',
    'getVisitSummaryCustomers',
    'getCustomerHistory',
    'refreshDashboardData'
  ];

  const missing = endpoints.filter((name) =>
    !new RegExp('function\\s+' + name + '\\s*\\(').test(backend) || !html.includes(name)
  );

  if (missing.length) fail('Dashboard API contract', 'Missing backend/UI endpoint(s): ' + missing.join(', '));
  else pass('Dashboard API endpoint contract');

  const ids = [...html.matchAll(/\\bid=["']([^"']+)["']/g)].map((match) => match[1]);
  const duplicates = [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  if (duplicates.length) fail('HTML element IDs', 'Duplicate IDs: ' + duplicates.join(', '));
  else pass('HTML element IDs are unique');

  const requiredIds = [
    'refreshButton',
    'mapMonthFilter',
    'chartMonthFilter',
    'chartUnitFilter',
    'summaryMonthFilter',
    'statusVisitChart',
    'acknowledgementVisitChart',
    'visitMatrixSummary',
    'summaryCustomerModal'
  ];
  const missingIds = requiredIds.filter((id) => !ids.includes(id));
  if (missingIds.length) fail('Dashboard UI structure', 'Missing element IDs: ' + missingIds.join(', '));
  else pass('Dashboard UI required elements');
}

if (failures.length) {
  console.error('\\nValidation failed: ' + failures.length + ' issue(s).');
  process.exit(1);
}

console.log('\\nValidation successful: ' + checks.length + ' checks passed.');
