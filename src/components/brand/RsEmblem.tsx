import { useEffect, useState } from 'react';

export function RsEmblem({ size = 24 }: { size?: number }) {
  const [cleanSrc, setCleanSrc] = useState<string>('/logo.png');

  useEffect(() => {
    const img = new Image();
    img.src = '/logo.png';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0);
      const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const data = imgData.data;
      let minX = canvas.width, minY = canvas.height, maxX = 0, maxY = 0;

      for (let y = 0; y < canvas.height; y++) {
        for (let x = 0; x < canvas.width; x++) {
          const i = (y * canvas.width + x) * 4;
          const r = data[i], g = data[i + 1], b = data[i + 2];
          if (r > 210 && g > 210 && b > 210) {
            data[i + 3] = 0;
          } else if (data[i + 3] > 20) {
            if (x < minX) minX = x;
            if (y < minY) minY = y;
            if (x > maxX) maxX = x;
            if (y > maxY) maxY = y;
          }
        }
      }
      ctx.putImageData(imgData, 0, 0);

      const w = Math.max(1, maxX - minX + 1);
      const h = Math.max(1, maxY - minY + 1);
      const out = document.createElement('canvas');
      out.width = w;
      out.height = h;
      out.getContext('2d')?.drawImage(canvas, minX, minY, w, h, 0, 0, w, h);
      setCleanSrc(out.toDataURL('image/png'));
    };
  }, []);

  return (
    <img
      src={cleanSrc}
      alt="RiftSense"
      style={{ height: size, width: 'auto' }}
      className="object-contain select-none"
    />
  );
}

export function RiftSenseLogo({ size = 26 }: { size?: number }) {
  return (
    <span className="flex items-center gap-2 select-none">
      <RsEmblem size={size} />
      <span className="font-display text-[17px] font-extrabold tracking-tight leading-none">
        <span className="text-white">Rift</span>
        <span className="text-[#10B981]">Sense</span>
      </span>
    </span>
  );
}

export default RsEmblem;