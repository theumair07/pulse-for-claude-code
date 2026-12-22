'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { norm, findProject } = require('../lib/paths');

const projects = [
  { id: 'northwind', path: 'D:\\Sites\\northwind' },
  { id: 'sites', path: 'D:\\Sites' },
  { id: 'deep', path: 'D:\\Sites\\northwind\\packages\\app' },
];
const find = cwd => (findProject(projects, cwd) || {}).id || null;

test('norm: case, slashes, trailing slash, Git Bash and \\\\?\\ forms', () => {
  assert.equal(norm('D:\\Sites\\Northwind\\'), 'd:/sites/northwind');
  assert.equal(norm('d:/sites//northwind/'), 'd:/sites/northwind');
  assert.equal(norm('/d/Sites/northwind'), 'd:/sites/northwind');
  assert.equal(norm('\\\\?\\D:\\Sites\\northwind'), 'd:/sites/northwind');
  assert.equal(norm('D:\\'), 'd:/');
});

test('findProject: exact folder, any case, any slashes', () => {
  assert.equal(find('D:\\Sites\\northwind'), 'northwind');
  assert.equal(find('d:/SITES/NORTHWIND/'), 'northwind');
  assert.equal(find('/d/Sites/northwind'), 'northwind');
});

test('findProject: subfolders belong to the project', () => {
  assert.equal(find('D:\\Sites\\northwind\\src\\components'), 'northwind');
});

test('findProject: the deepest tracked project wins', () => {
  assert.equal(find('D:\\Sites\\northwind\\packages\\app\\src'), 'deep');
  assert.equal(find('D:\\Sites\\other'), 'sites');
});

test('findProject: a name that only starts the same is NOT a match', () => {
  const only = [{ id: 'northwind', path: 'D:\\Sites\\northwind' }];
  assert.equal(findProject(only, 'D:\\Sites\\northwind2'), null);
  assert.equal(findProject(only, 'D:\\Sites\\northwind-old\\src'), null);
  assert.equal(findProject(only, 'D:\\Sites'), null);
  assert.equal(findProject(only, ''), null);
});
