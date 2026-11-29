// Release builds (NODE_ENV=production, i.e. EAS / expo export): console.* calls are removed from the bundle, so the
// app does no log formatting on a phone. Development builds keep them.
function stripConsole({ types: t }) {
  return {
    visitor: {
      CallExpression(path) {
        const callee = path.get('callee');
        if (!callee.isMemberExpression()) return;
        if (!callee.get('object').isIdentifier({ name: 'console' })) return;
        if (path.scope.hasBinding('console')) return;
        const stmt = path.parentPath;
        if (stmt.isExpressionStatement()) stmt.remove();
        else path.replaceWith(t.identifier('undefined'));
      },
    },
  };
}

module.exports = function (api) {
  // cached per NODE_ENV, so the release and development bundles never share a transform
  const production = api.env('production');
  api.cache.using(() => process.env.NODE_ENV);
  return {
    presets: ['babel-preset-expo'],
    plugins: production ? [stripConsole] : [],
  };
};
