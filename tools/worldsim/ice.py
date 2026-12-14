"""A confined flowline glacier and its meltwater fans."""
import json
from pathlib import Path
import numpy as np
from scipy import ndimage as nd


def glaciation(bed,ice,free,ramp,field):
    control = json.loads(Path('artifacts/ice.json').read_text())
    coords = np.arange(-22000,22001,20,dtype='f')
    cut, drift, braid = (np.zeros_like(bed) for _ in range(3))
    section = np.s_[:np.searchsorted(coords,control['join']),np.searchsorted(coords,5300):np.searchsorted(coords,12500)]
    x,z = coords[None,section[1]],coords[section[0],None]
    h = bed[section]
    axis = np.array(control['axis'],dtype='f')[section[0],None]
    # Accumulate snow above the equilibrium line. Flux in each downstream
    # section is snowfall upstream less ablation along the exposed tongue.
    accumulation = (ramp(870,1540,h)*1.7-.68)*ice[section]
    flux = np.maximum(0,np.cumsum(accumulation.sum(axis=1)))[:,None]
    flux /= max(1,flux.max())
    width = 475+330*np.sqrt(flux)
    cross = np.abs(x-axis)/width
    thickness = np.sqrt(np.maximum(0,1-cross**2))*np.sqrt(flux)
    speed = np.sqrt(flux)*ramp(-8700,-10700,z)
    # Basal abrasion is strongest on the broad sliding floor. The walls
    # taper steeply at the lateral margin, leaving a U section.
    abrasion = (55+155*speed)*thickness*(1-ramp(.79,1.08,cross))
    till = (12+27*speed)*np.exp(-((cross-.99)/.082)**2)
    # Smaller tributaries join the trunk above its more deeply eroded
    # bed. Rotational scour widens each head into a bowl behind the lip.
    for side,station,length in [(-1,-11600,2050),(1,-15100,2480),(-1,-17200,2210),(1,-19500,2130)]:
        along = side*(x-axis)-480
        lateral = z-station+.33*along+105*np.sin(along/425)
        radius = np.hypot((along-length)/680,lateral/525)
        bowl = 155*(1-ramp(.32,1.08,radius))
        branch = ramp(0,490,along)*(1-ramp(length,length+400,along))
        hanging = branch*(1-ramp(125,445,np.abs(lateral)))*(44+38*flux)
        abrasion += np.maximum(bowl,hanging)
        till += branch*12*np.exp(-((np.abs(lateral)-360)/68)**2)
    # Ice carries a fraction of the excavated load toward its terminus.
    # A lobe of debris remains above each meltwater fan.
    supply = nd.gaussian_filter1d(abrasion.sum(axis=1),28)[:,None]
    till *= np.clip(supply/4200,0,1)
    for k,source in enumerate(control['outlets']):
        toe = source['z']
        path = np.asarray(source['path'],dtype='f')[section[0],None]
        distance = np.hypot(x-source['x'],z-toe)
        till += 19*np.exp(-((distance-365)/84)**2)*ramp(100,255,np.abs(x-source['x']))
        t = np.clip((z-toe)/(control['join']-toe),0,1)
        spread = np.sin(t*np.pi)
        fan = ramp(0,.13,t)*(1-ramp(.73,1,t))*(1-ramp(150,415,np.abs(x-path)))
        # Braid across the apron and rejoin the surveyed main channels.
        # Flow is split over gravel bars according to the upstream ice flux.
        gravel = 1.4+3.7*(1-t)+.75*np.sin(x/24+z/81)
        abrasion += fan*np.maximum(0,h-gravel)
        till += fan*np.maximum(0,gravel-h)
        side = 1 if k==0 else -1
        for offset in [225,-135]:
            thread = path + side*spread*(offset+45*np.sin(z/83+k)+23*np.sin(z/46))
            radius = 12+10*np.sqrt(flux)
            amount = (1-ramp(radius,radius+20,np.abs(x-thread)))*(spread>0)
            braid[section] = np.maximum(braid[section],amount)
    cut[section] = np.minimum(.91*np.maximum(h,0),abrasion)*free[section]
    drift[section] = till*free[section]
    field('glacialScour',cut,0,180)
    field('moraines',drift,0,32)
    field('outwash',braid)
    return cut,drift,braid
