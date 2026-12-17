import { TickTickMainPage } from '../src/components/mainPage.js';
import { TickTickWidget } from '../src/components/widget.js';
import { TickTickWidgetConfig } from '../src/components/widgetConfig.js';

export default {
  pages: {
    'ticktick-main': {
      component: TickTickMainPage,
      type: 'main',
      background: '#f4f6f4',
      backgroundDark: '#101613',
      headerTextColor: '#1e2a26',
      headerTextColorDark: '#eef4f1',
      width: 1080,
      height: 740,
      resize: true,
      move: true,
      showFullscreenBtn: true,
    },

    'ticktick-widget-config': {
      component: TickTickWidgetConfig,
      background: '#f4f6f4',
      backgroundDark: '#101613',
      headerTextColor: '#1e2a26',
      headerTextColorDark: '#eef4f1',
      width: 560,
      height: 600,
      move: true,
    },
  },

  widgets: {
    'ticktick-widget': {
      component: TickTickWidget,
      configComponentName: 'ticktick-widget-config',
      widgetName: '$t:WIDGET_NAME',
      widgetDescription: '$t:WIDGET_DESCRIPTION',
      sort: 10,
      size: ['2x2', '2x4', '4x4', '1xfull'],
      background: '',
    },
  },
};
