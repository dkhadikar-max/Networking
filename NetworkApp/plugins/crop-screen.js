// The photo cropping screen belongs to expo-image-picker. By default its CROP button is black on dark grey, or white
// on white, depending on the phone. This gives it the app's own colours, in light and dark mode alike.
const { withDangerousMod } = require('expo/config-plugins');
const fs = require('fs');
const path = require('path');

const COLORS = { expoCropToolbarColor: '#157A6E', expoCropToolbarIconColor: '#FFFFFF', expoCropToolbarActionTextColor: '#FFFFFF', expoCropBackButtonIconColor: '#FFFFFF', expoCropBackgroundColor: '#0F172A' };

module.exports = config => withDangerousMod(config, ['android', async c => {
  const xml = `<resources>\n${Object.entries(COLORS).map(([k, v]) => `  <color name="${k}">${v}</color>`).join('\n')}\n</resources>\n`;
  for (const dir of ['values', 'values-night']) {
    const to = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res', dir);
    fs.mkdirSync(to, { recursive: true });
    fs.writeFileSync(path.join(to, 'crop_screen.xml'), xml);
  }
  return c;
}]);
