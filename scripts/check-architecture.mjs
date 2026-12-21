import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, normalize, sep } from 'node:path';
import ts from 'typescript';

// Remove a baseline entry as its database work moves into a service.
const legacy = new Set(['alerts/alerts', 'health', 'positions/positions', 'reports/reports', 'users/users', 'vehicles/vehicles']
  .map(name => 'apps/api/src/' + name + '.controller.ts'));
const views = new Set(['sharing/SharingPage', 'maplayers/MapLayersPage', 'vehicles/VehicleDialog',
  'vehicles/groups/GroupsPage', 'geofences/GroupsPage', 'map/MapView'].map(p => 'apps/web/src/components/' + p + '.tsx'));
// `protocols` is the registry of protocols, routes and ports: a pure package with no database or
// network access. The API takes a new device's default route from it, so it is allowed there as it
// already is in ingest.
const allowed = { 'apps/web': ['core', 'core/browser'], 'apps/api': ['core', 'db', 'protocols'], 'apps/ingest': ['core', 'db', 'protocols'],
  'packages/core': [], 'packages/db': ['core'] };
let count = 0;
for (const [root, deps] of Object.entries(allowed)) {
  const dir = root + '/src';
  for (const name of readdirSync(dir, { recursive: true })) {
    const file = join(dir, name).split(sep).join('/');
    if (!/\.tsx?$/.test(file) || file.startsWith('packages/db/src/generated/')) continue;
    const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
    count++;
    function check(node, path) {
      const fail = rule => {
        const line = source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        console.error(file + ':' + line, rule, path);
        process.exitCode = 1;
      };
      if (path.startsWith('@awcit/') && !deps.includes(path.slice(7))) fail('Use an allowed public package entry point');
      if (path.startsWith('.') && !normalize(join(dirname(file), path)).split(sep).join('/').startsWith(root + '/'))
        fail('Relative import leaves workspace');
      if (file.endsWith('.controller.ts') && !legacy.has(file) && /@awcit\/db|prisma\.service|@prisma\/client/.test(path))
        fail('Move database work into a feature service');
      if (views.has(file) && /\/lib\/api$/.test(path)) fail('Move API calls into the feature hook');
      if (root === 'apps/web' && /^(@prisma\/|pg$)/.test(path)) fail('Use the HTTP API');
    }
    function visit(node) {
      const spec = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier :
        ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          node.expression.getText(source) === 'require') ? node.arguments[0] : undefined;
      if (spec && ts.isStringLiteral(spec)) check(node, spec.text);
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}
console.log('Checked workspace imports in', count, 'source files.');
