// The orange-line theme. `astryx experimental theme editor` wrote this file once and never changes it again.
// The checked settings live in orange-line.settings.json and the generated orange-line.settings.ts;
// change them with `astryx experimental theme editor set orange-line ...`. Add your own changes below: they win over the settings.
import {defineTheme} from '@astryxdesign/core/theme';
import {orangeLineSettings} from './orange-line.settings';

export const orangeLineTheme = defineTheme({
  extends: orangeLineSettings,
  name: 'orange-line',
});
