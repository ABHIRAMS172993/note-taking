/**
 * Utility functions for image manipulation and clipboard copying
 */

export const copyImageToClipboard = async (imageUrl: string): Promise<boolean> => {
  return new Promise((resolve, reject) => {
    // 1. If it's a data URL or blob URL, load into image and render to canvas to ensure PNG format
    const img = new Image();
    img.crossOrigin = 'anonymous';
    
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = img.naturalWidth || img.width;
        canvas.height = img.naturalHeight || img.height;
        
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          throw new Error('Canvas 2D context not available');
        }
        
        ctx.drawImage(img, 0, 0);
        
        // Browsers strictly require image/png for ClipboardItem
        canvas.toBlob(async (blob) => {
          if (!blob) {
            reject(new Error('Failed to export canvas to PNG blob'));
            return;
          }

          try {
            await navigator.clipboard.write([
              new ClipboardItem({
                'image/png': blob,
              }),
            ]);
            resolve(true);
          } catch (clipErr) {
            console.error('ClipboardItem write error:', clipErr);
            reject(clipErr);
          }
        }, 'image/png');
      } catch (err) {
        reject(err);
      }
    };

    img.onerror = (err) => {
      reject(new Error('Failed to load snapshot image into memory: ' + err));
    };

    img.src = imageUrl;
  });
};
