"use strict";
// Loads the shared browser scripts into a sandbox, the same way the pages do (one shared global scope),
// and hands back the functions the tests need. No browser and no packages: only Node's own `vm`.
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

const ROOT = path.join(__dirname, '..');
const NAMES = ['HEX', 'SQRT3', 'DIRS', 'axToPx', 'pxToAx', 'keyOf', 'offToAx', 'edgeKey', 'inB', 'levelsOf', 'nearestFloor', 'floorStep',
  'floorZone', 'roofHexes', 'lineEdges', 'normalizeMap', 'TOKEN_FP', 'tokenCells', 'cellAt', 'hd', 'hkey', 'setDist', 'hexLine',
  'lineArea', 'coneArea', 'burstArea', 'stepInfo', 'findPath', 'straightRoute', 'coverBetween', 'floorOf', 'hostileTo'];

function load() {
  const ctx = vm.createContext({ console });
  for (const f of ['hexmap_core.js', 'hexmap_rules.js'])
    vm.runInContext(fs.readFileSync(path.join(ROOT, f), 'utf8'), ctx, { filename: f });
  // top-level const/function live in the sandbox's shared scope; read them out by name
  return vm.runInContext(`({ ${NAMES.join(', ')} })`, ctx);
}

module.exports = load();
