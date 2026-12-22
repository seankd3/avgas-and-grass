"""Recarve the open slopes between the surveyed water and the built land.

The regional pass fixes the range layout and the drainage network. Its eight
flow directions score straight grooves into every slope. Dissolve them, then
erode the slopes again at 10 m with runoff that can leave in any direction.
"""
import ctypes as ct
import json
from pathlib import Path
import numpy as np
from scipy import ndimage as nd

coords = np.arange(-22000,22001,20,dtype='f')


def octave(rng, wavelength, n):
    # Smooth value noise with one lattice node per wavelength.
    nodes = int(np.ceil((n-1)*20/wavelength))+4
    lattice = rng.random((nodes,nodes),dtype='f')*2-1
    at = np.arange(n,dtype='f')*20/wavelength+1
    return nd.map_coordinates(lattice,np.meshgrid(at,at,indexing='ij'),order=3,mode='nearest').astype('f')


def clearance(ramp, sites=True):
    """0 at the named wrecks and the analytic cataracts, 1 away from them."""
    fixed = json.loads(Path('artifacts/fixed.json').read_text())
    x,z = coords[None,:],coords[:,None]
    keep = np.ones((len(coords),len(coords)),dtype='f')
    for site in fixed['sites'] if sites else []:
        keep *= ramp(60,190,np.hypot(x-site['x'],z-site['z']))
    for box in fixed['falls']:
        outside = np.maximum(np.abs(x-box['x'])-546, np.maximum(box['z0']-z, z-box['z1']))
        keep *= ramp(0,260,outside)
    return keep


def tarns(bed, ramp):
    """Scour a bowl 2.7 m deep behind a low rim at each lake named by a site."""
    fixed = json.loads(Path('artifacts/fixed.json').read_text())
    x,z = coords[None,:],coords[:,None]
    for site in fixed['sites']:
        if not site.get('tarn'):
            continue
        dx,dz = x-site['x'],z-site['z']
        reach = np.hypot(dx,dz)*(1+.13*np.sin(3*np.arctan2(dz,dx)+.8))
        level = np.median(bed[reach<60])
        rim = np.maximum(bed,level+.25)*(reach<130)+bed*(reach>=130)
        bed = np.where(reach<78,level+.25-2.95*(1-ramp(38,78,reach)),rim)
    return bed.astype('f4')


def openness(water, base, shore, ice, pad, corridor, ramp):
    """1 where the slope may move, 0 beside water, runways and fixed sites."""
    x,z = coords[None,:],coords[:,None]
    wet = nd.distance_transform_edt((water==0)&(base>0)).astype('f')*20
    edge = 22000-np.maximum(np.abs(x),np.abs(z))
    keep = ramp(30,150,wet)*ramp(60,210,shore)*ramp(70,300,pad)*ramp(15,170,corridor)*ramp(100,900,edge)
    keep *= clearance(ramp)
    return keep*(1-ramp(.06,.4,ice)), keep


def roughness(rng, n, ramp, bed):
    # Runoff needs somewhere to gather. A smooth slope sheds parallel rills.
    dz,dx = np.gradient(nd.gaussian_filter(bed,6),20)
    steep = ramp(.04,.62,np.hypot(dx,dz))
    rough = sum(a*octave(rng,w,n) for w,a in [(1250,46),(560,26),(260,13),(120,6.5),(62,3)])
    return rough*(.06+.94*steep)


def recarve(ground, water, base, shore, ice, pad, corridor, rock, ramp, field, steps=960, strength=1.5e-3):
    n = len(ground)
    rng = np.random.default_rng(1967)
    move,smooth_ice = openness(water,base,shore,ice,pad,corridor,ramp)
    field('recarved',move)
    # Melt out the one-cell grooves. Glacier ice has no grooves at all.
    start = ground+move*(nd.gaussian_filter(ground,1.3)-ground)
    start += (smooth_ice-move)*(nd.gaussian_filter(ground,5)-start)
    start += move*roughness(rng,n,ramp,start)
    start = np.maximum(start,np.where(base>0,.1,base))

    fine = 2*n-1
    def finer(a):
        return nd.zoom(a,fine/n,order=1).astype('f4')
    def coded(a):
        return np.rint(np.clip(finer(a),0,1)*255).astype('u1')
    height = finer(start)
    belts = np.clip(.5+.4*(rock-.5)+sum(a*octave(rng,w,n) for w,a in [(1700,.22),(430,.24),(180,.42),(85,.36)]),0,1)
    drained = np.empty_like(height)
    native = ct.CDLL(str(Path('artifacts/relief.so')))
    f = np.ctypeslib.ndpointer(np.float32,shape=height.shape,flags='C_CONTIGUOUS')
    u = np.ctypeslib.ndpointer(np.uint8,shape=height.shape,flags='C_CONTIGUOUS')
    native.carve.argtypes = [ct.c_int,ct.c_int,ct.c_float,f,f,u,u]
    native.carve.restype = ct.c_char_p
    error = native.carve(fine,steps,strength,height,drained,coded(move),coded(belts))
    if error:
        raise RuntimeError(error.decode())
    carved = nd.gaussian_filter(height,.6)[::2,::2]
    # Ground that must not move keeps its exact surveyed height.
    return np.where(smooth_ice>0,carved,ground)
