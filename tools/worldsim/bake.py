"""20 m cells in metres, rows southward. CPU priority flood + CUDA erosion."""
import ctypes as ct
import gzip
from ecology import habitat
from ice import glaciation
from relief import clearance, octave, recarve, roughness, tarns
from pathlib import Path
import numpy as np
from PIL import Image
from scipy import ndimage as nd

out = Path('artifacts')
n = 2201
base, shore, ice, pad, rock, corridor = np.fromfile(out/'base.f32', '<f4').reshape(6,n,n)
native = ct.CDLL(str(out/'erosion.so'))
f = np.ctypeslib.ndpointer(np.float32, shape=base.shape, flags='C_CONTIGUOUS')
i = np.ctypeslib.ndpointer(np.int32, shape=base.shape, flags='C_CONTIGUOUS')
native.route.argtypes = [ct.c_int,f,f,f,f,i,i]
native.breach.argtypes = [ct.c_int,f,i,i,f,f]
native.deposit.argtypes = [ct.c_int,f,i,i,f,f]
native.erode.argtypes = [ct.c_int,f,f,f,f]
native.erode.restype = ct.c_char_p
stage, area = np.empty_like(base), np.empty_like(base)
direction, order = (np.empty_like(base, dtype=np.int32) for _ in range(2))


# Fine texture of the ground. It steers water across flats and the rake of talus.
seed = np.random.default_rng(1906)
grain = np.clip(.5+.5*octave(seed,420,n)+.35*octave(seed,150,n)+.2*octave(seed,60,n),0,1)


def ramp(a,b,x):
    t = np.clip((x-a)/(b-a),0,1)
    return t*t*(3-2*t)


def field(name, data, lo=0, hi=1):
    gray = np.clip((data-lo)/(hi-lo), 0, 1)
    Image.fromarray(np.rint(gray*255).astype('u1')).save(out/'maps'/f'{name}.png')


def route(bed):
    native.route(n,bed,grain,stage,area,direction,order)


def landscape():
    # Retain the authored watersheds, ice fronts, coast and occupied benches.
    # The waterfalls launch from the authored lip of each gorge.
    free = ramp(65,260,pad)*ramp(8,88,shore)*clearance(ramp,sites=False)
    uplift = base * (.78 + .44*rock)
    field('uplift',uplift,0,2200)
    bed = base + (uplift-base)*free
    bed += free*clearance(ramp)*(1-ramp(.06,.4,ice))*roughness(seed,n,ramp,bed)
    bed = np.maximum(bed,np.where(base>0,.1,base))
    erosion,deposition,braid = glaciation(bed,ice,free,ramp,field)
    bed += deposition-erosion
    # Each epoch starts with a new drainage graph. Spread the load across
    # the wider fan below a slope break, keeping a narrow inner levee.
    resistance = 1.55-rock
    for _ in range(3):
        route(bed)
        sediment = np.empty_like(base)
        settled = np.zeros_like(base)
        error = native.erode(n,bed,area,resistance,sediment)
        if error:
            raise RuntimeError(error.decode())
        erosion += sediment*free
        native.deposit(n,stage,direction,order,sediment,settled)
        fan = nd.gaussian_filter(settled,4.5)*.75 + nd.gaussian_filter(settled,1.2)*.25
        alluvium = np.minimum(4,fan)*(1-ramp(60,1200,area))
        # Repeated high stands leave stepped alluvial benches above the river.
        terrace = ramp(25,58,shore)+ramp(89,104,shore)+ramp(166,181,shore)
        laid = alluvium*(1+terrace*.47*(1-ramp(175,320,shore)))
        deposition += laid*free
        bed = base + free*(bed+laid-base)
    route(bed)
    cut = bed.copy()
    native.breach(n,cut,direction,order,bed,grain)
    incision = (bed-cut)*free
    bed -= incision
    erosion += incision
    field('erosion',erosion,0,45)
    field('deposition',deposition,0,6)
    # The secondary distributaries carry diverted meltwater. Their beds
    # descend to the existing tidal outlets, independent of D8 sheet runoff.
    z = np.arange(-22000,22001,20,dtype='f')[:,None]
    grade = .6+np.maximum(0,-7400-z)*.0014
    bed -= braid*np.maximum(0,bed-grade)
    return tarns(bed,ramp),erosion,deposition,braid


def waterways(ground,braid):
    route(ground)
    assert stage.max() < 65536
    depth = stage-ground
    # Infill shallow hollows, deposit fines below deep tarns. Under ice and
    # built areas runoff continues in the graph but stays below the surface.
    lake = nd.maximum_filter(depth,3) >= 12
    stream = (area >= 1200) | (braid>.55)
    exposed = (ice<.32) & (pad>80) & (shore>0)
    water = np.where(lake,np.minimum(depth,220),0)
    water = np.where((water==0)&stream,220+np.clip(np.log2(area)-6,2,18),water)
    return np.where(base<=0,255,np.where(exposed,water,0)).astype('u1')


def drainage(bed,braid):
    # Quantize *before* routing. Store hydraulic head so even a flat lake
    # has a provably non-increasing path through its spillway to an outlet.
    def quantize(bed):
        return np.where(base<=0,0,np.maximum(1,np.rint(bed*10)))
    planned = waterways(quantize(bed),braid)
    carved = recarve(bed,planned,base,shore,ice,pad,corridor,rock,ramp,field)
    # Fresh pits on the recarved slopes are dry hollows. Only the planned
    # tarns hold water, so level the rest up to their spill point.
    ground = quantize(carved)
    route(ground)
    ground = np.where((planned>0)|(ice>=.32)|(pad<=80),ground,stage)
    water = waterways(ground,braid)
    bed = np.where((ground==stage)&(base>0),stage*.1,carved)
    print('Max cells drained, lake cells, stream cells:',area.max(),
          np.sum((water>0)&(water<=220)),np.sum((water>220)&(water<255)))
    field('height',stage,0,22000)
    field('flow',np.log2(area),0,16)
    field('water',water>0)
    field('lakes',(water>0)&(water<=220))
    flow = (np.minimum(31,np.floor(2*np.log2(area))).astype('u1')<<3) | (direction&7).astype('u1')
    return bed,water,flow


def pack(water,flow,plants):
    total = 0
    for j in range(5):
        for k in range(5):
            s = np.s_[440*j:440*j+441,440*k:440*k+441]
            h = stage[s].astype('<u2')
            h[:,1:] = np.diff(h,axis=1)
            # Separate byte planes improve DEFLATE's match length.
            raw = b''.join(p.tobytes() for p in (h.astype('u1'),(h>>8).astype('u1'),flow[s],water[s]))
            raw += b"".join(a[s].tobytes() for a in plants)
            tile = gzip.compress(raw,compresslevel=6,mtime=0)
            Path(f'public/worldsim/{j}-{k}.bin').write_bytes(tile)
            total += len(tile)
    print('Bytes:',total)


bed,erosion,deposition,braid = landscape()
surveyed = bed
bed,water,flow = drainage(bed,braid)
erosion += np.maximum(0,surveyed-bed)
plants = habitat(bed,area,water,ice,shore,rock,erosion,deposition,ramp,field)
pack(water,flow,plants)
