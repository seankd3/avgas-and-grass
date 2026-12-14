"""Boreal succession and habitat on the final catchments."""
import numpy as np
from scipy import ndimage as nd


def unit(x):
    return np.clip(x,0,1)


def fire_history(fuel, moisture, water):
    # A fire front can traverse one 80 m patch per step. A wet channel
    # breaks the front, dry fuel and prevailing westerlies extend it.
    rng = np.random.default_rng(1997)
    fuel = nd.uniform_filter(fuel,4)[::4,::4]
    wet = nd.uniform_filter(moisture,4)[::4,::4]
    barrier = nd.maximum_filter(water,4)[::4,::4] > 0
    cost = 1.1 + wet*1.4 - fuel*.67 + rng.random(fuel.shape,dtype='f')*.88
    age = np.full(fuel.shape,255,dtype='u1')
    for years in [128,78,42,21,9,2]:
        ignited = (rng.random(fuel.shape)<.00012) & (fuel>.28) & (wet<.76)
        front = ignited*rng.uniform(6,35,fuel.shape).astype('f')
        for _ in range(30):
            near = nd.maximum_filter(front,3)
            near[:,1:] = np.maximum(near[:,1:],front[:,:-1]+.44)
            front = np.where(barrier | (fuel<.12),0,np.maximum(front,near-cost))
        age[front>0] = years
    return nd.zoom(age, (len(water)/len(age)),order=0)


def habitat(bed,area,water,ice,shore,rock,erosion,deposition,ramp,field):
    # +Z is south. Positive dz means a north-facing normal.
    z,x = np.gradient(nd.gaussian_filter(bed,1.35),20)
    slope = np.hypot(z,x)
    sun = unit(.52-.84*z/np.sqrt(1+slope*slope))
    summer = 12.4-.0063*bed+2.5*(sun-.5)
    # Upwind relief dries leeward basins. The air mass recovers with fetch.
    ridge = np.zeros_like(bed)
    for k in range(1,len(bed)):
        ridge[:,k] = np.maximum(bed[:,k-1],ridge[:,k-1]-3.2)
    rain = unit(.62+.17*rock+.19*np.tanh(x*3)-.49*ramp(40,1050,ridge-bed))
    frost = unit((10.9-summer)*.24+.98*(.57-sun)+.24*rain)
    basin = unit(np.log2(area)/11)
    distance = nd.distance_transform_edt(water==0).astype('f')*20
    riparian = 1-ramp(4,145,np.minimum(distance,shore))
    seep = nd.gaussian_filter(basin,2)
    wet = unit((.27*rain+.38*basin+.49*seep+.21*frost+.43*riparian)*
               (1-.78*ramp(.01,.55,slope)))
    wet[water>0] = 1
    moisture = unit(.55*rain+.63*wet+.11*frost-.19*sun)
    soil = unit(.57+.19*rock+.29*wet-.45*ramp(.15,.86,slope)
                +.33*np.tanh(deposition)-.64*np.tanh(erosion*.16)-.3*frost)
    muskeg = ramp(.48,.83,wet)*(1-ramp(.035,.15,slope))
    tree = ramp(9.6,11.6,summer)*(1-ramp(.32,.74,slope))*(1-.67*frost)
    tree *= ramp(.08,.46,soil)*(1-.61*muskeg)
    open_land = (water==0) * (1-ramp(.08,.45,ice))
    age = fire_history(tree*open_land,moisture,water)
    old = ramp(16,105,age.astype('f'))
    pioneer = ramp(3,22,age.astype('f'))*(1-ramp(55,138,age.astype('f')))
    # Light and rooting space limit total cover. Relative resource scores
    # determine which species occupy the overstorey and the gaps below.
    potential = [
        (.13+wet**2+frost)*(.24+.76*old),
        2.6*soil*(1-wet)*(1-frost)*(.13+.87*old),
        (.21+1.5*pioneer)*moisture*(1-muskeg),
        (.16+2*pioneer)*sun**2*(1-wet),
        2.8*riparian*soil*moisture*(1-muskeg)*(.41+.59*old),
    ]
    canopy = tree*open_land*ramp(2,42,age.astype('f'))*(.64+.36*soil)
    weights = [score**1.65 for score in potential]
    total = sum(weights)+1e-6
    trees = [canopy*w/total for w in weights]
    bare = unit(.77*(1-soil)+.64*ramp(.38,.92,slope)+.47*ramp(720,1550,bed))
    shrubs = [
        2.2*riparian*wet,
        moisture*soil*(.23+ramp(.02,.24,slope)+.48*pioneer),
        (.21+frost)*soil*(1-muskeg),
        muskeg*2.4+.27*wet,
        (.1+frost)*(1-wet)*(1-ramp(680,1460,bed)),
    ]
    floor = open_land*(1-canopy)*(1-bare)
    total = sum(shrubs)+.005
    fields = [*trees, *[floor*w/total for w in shrubs], open_land*bare*(1-canopy),
              canopy, moisture, wet, soil, frost]
    names = ['blackSpruce','whiteSpruce','birch','aspen','balsamPoplar','willow','alder',
             'dwarfBirch','tussock','heath','scree','canopy','moisture','wetness','soil','permafrost']
    field('temperature',summer,-5,14)
    field('insolation',sun)
    field('precipitation',rain)
    field('muskeg',muskeg)
    field('burnAge',age,0,255)
    print('Burn ages:',np.unique(age,return_counts=True))
    for name,values in zip(names,fields):
        field(name,values)
        assert np.isfinite(values).all() and values.min()>=0 and values.max()<=1.0001
    # Square-root companding keeps small species shares in four bits.
    packed = [np.rint(np.sqrt(values)*15).astype('u1') for values in fields]
    return [a | (b<<4) for a,b in zip(packed[::2],packed[1::2])] + [age]
