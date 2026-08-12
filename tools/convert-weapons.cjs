const fs = require('fs');
const path = require('path');
const sharp = require('sharp');

const dir = path.join(__dirname, '..', 'public', 'assets', 'weapons');
if (!fs.existsSync(dir)) {
  console.error('weapons dir not found:', dir);
  process.exit(1);
}

const files = fs.readdirSync(dir).filter(f => f.endsWith('.svg'));
if (files.length === 0) {
  console.error('no svg files found in', dir);
  process.exit(1);
}

(async () => {
  for (const f of files) {
    const id = path.basename(f, '.svg');
    const svgPath = path.join(dir, f);
    const pngPath = path.join(dir, `${id}.png`);
    const webpPath = path.join(dir, `${id}.webp`);
    try {
      const svg = fs.readFileSync(svgPath);
      // Render at 640x320 for better quality, preserve aspect
      await sharp(svg)
        .resize(640, 320, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .png({ quality: 90 })
        .toFile(pngPath);
      await sharp(svg)
        .resize(640, 320, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
        .webp({ quality: 85 })
        .toFile(webpPath);
      console.log('wrote', pngPath, webpPath);
    } catch (err) {
      console.error('failed to convert', svgPath, err);
    }
  }
})();
