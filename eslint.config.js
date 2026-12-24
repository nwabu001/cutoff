import globals from 'globals';

export default [
  { ignores: ['node_modules/**', 'bench/results/**'] },
  {
    files: ['src/**/*.js', 'bench/**/*.js', 'test/**/*.js', 'scripts/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: globals.node },
    rules: { 'no-unused-vars': 'error', 'no-undef': 'error', 'no-unreachable': 'error', eqeqeq: ['error', 'smart'], 'prefer-const': 'error' },
  },
  {
    files: ['public/**/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: globals.browser },
    rules: { 'no-unused-vars': 'error', 'no-undef': 'error', eqeqeq: ['error', 'smart'], 'prefer-const': 'error' },
  },
];
