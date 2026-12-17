export default {
  appJsonVersion: '1.1',
  author: 'sundida',
  microAppId: 'sundida-dida-tasks',
  version: '1.0.2',
  entry: 'main.js',
  icon: 'icon.png',
  debug: false,

  appInfo: {
    appName: '$t:APP_NAME',
    description: '$t:APP_DESCRIPTION',
    networkDescription: '$t:NETWORK_DESCRIPTION',
  },

  locales: {
    'zh-CN': 'zh-CN.json',
    'en-US': 'en-US.json',
  },
  defaultLocale: 'zh-CN',

  permissions: [
    'network',
    'dataNode',
  ],

  networkDomains: [
    'api.dida365.com',
  ],

  dataNodes: {
    ticktick: {
      scope: 'user',
      isPublic: false,
    },
  },
};
