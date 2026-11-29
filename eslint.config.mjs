import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'public/**/*', 'node_modules/**/*', 'ezgif-2cdd25856151c96f-png-split/**/*']
  },
  firebaseRulesPlugin.configs['flat/recommended']
];
