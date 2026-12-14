"""Pack the material channels that aren't already in the gameplay lattice."""
import gzip
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter


def build():
    maps = Path('artifacts/maps')
    def read(name):
        return np.asarray(Image.open(maps/f'{name}.png'), dtype=np.float32)/255

    # Consume the actual sediment budget and 20 m ice footprint. Snow holds
    # lower on shaded slopes but is shed from steep faces and exposed ridges.
    ice = np.memmap('artifacts/base.f32', mode='r', dtype='<f4', shape=(5,2201,2201))[2]
    height = read('height')*2200
    dz,dx = np.gradient(gaussian_filter(height,1.15),20)
    retention = np.clip(1.65-np.hypot(dx,dz),0,1)
    snow = np.clip((height-705-320*read('insolation'))/245,0,1)*retention
    Image.fromarray(np.rint(snow*255).astype('u1')).save(maps/'snow.png')
    Image.fromarray(np.rint(ice*255).astype('u1')).save(maps/'glacier.png')
    # Centre a small low-pass filter on every other original node, including
    # both boundaries. Four bits of silt and snow share a byte.
    def plane(data,levels):
        return np.rint(gaussian_filter(data,.85)[::2,::2]*levels).astype('u1')

    packed = plane(read('deposition'),15) | (plane(snow,15)<<4)
    raw = packed.tobytes() + plane(ice,255).tobytes()
    blob = gzip.compress(raw,compresslevel=9,mtime=0)
    Path('public/worldsim/surface.bin').write_bytes(blob)
    print('Additional terrain bytes:',len(blob))


if __name__ == '__main__':
    build()
