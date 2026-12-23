"""Look at a world from above and from the air."""
import numpy as np
import torch
from scipy import ndimage as nd
from numba import njit, prange
from world import noise, ramp

DEV = 'cuda' if torch.cuda.is_available() else 'cpu'


def light(h, cell, sun=(-.55, .6, .58), lift=1.6, shadows=True):
    """Sunlight from the north-west with cast shadows and open-sky light."""
    dy, dx = np.gradient(h*lift, cell)
    n = np.stack([-dx, dy, np.ones_like(h)])/np.sqrt(1+dx*dx+dy*dy)
    s = np.array(sun)/np.linalg.norm(sun)
    lit = np.clip((n*s[:, None, None]).sum(0), 0, None)
    t = torch.tensor(h*lift, device=DEV)
    if shadows:
        flat = np.hypot(s[0], s[1])
        dark = torch.zeros_like(t)
        for k in range(1, 70):
            r, c = round(-s[1]/flat*k*1.0), round(s[0]/flat*k*1.0)
            other = torch.roll(t, (-r, -c), (0, 1))
            dark = torch.maximum(dark, torch.clamp((other-t-k*cell*s[2]/flat)/(cell*.8), 0, 1))
        lit = lit*(1-dark.cpu().numpy()*.85)
    sky = np.zeros_like(h)
    for width in (2, 6, 18):
        sky += np.clip((nd.gaussian_filter(h, width)-h)*lift/(width*cell), -.4, .6)
    return lit, np.clip(1-.75*sky, .3, 1.25)


def relief(world, water=None, lift=1.6):
    """A plain land map: height colour, shading, lakes and sea."""
    h = world.h
    stops = np.array([0, 40, 250, 700, 1300, 2000, 2900, 4500], 'f')
    colours = np.array([[96, 122, 84], [104, 128, 84], [132, 143, 94], [158, 148, 110], [150, 132, 112],
                        [160, 152, 146], [214, 216, 220], [250, 250, 252]], 'f')/255
    land = np.stack([np.interp(h, stops, colours[:, i]) for i in range(3)], -1)
    depth = np.clip(-h, 0, 3500)
    sea = np.stack([np.interp(depth, [0, 30, 150, 800, 3500], v) for v in
                    ([.36, .25, .15, .09, .05], [.58, .47, .34, .22, .13], [.62, .56, .46, .34, .23])], -1)
    lit, sky = light(np.maximum(h, 0), world.cell, lift=lift)
    shade = (lit*1.05+.38*sky)[..., None]
    pic = np.where((h > 0)[..., None], land*shade, sea*(1+.0*shade))
    if water is not None:
        pic = np.where((water > 0)[..., None] & (h > 0)[..., None], np.array([.13, .3, .42]), pic)
    return (np.clip(pic, 0, 1)**(1/1.12)*255).astype('u1')


def surface(world):
    thick = world.maps['ice']
    top = world.h+thick
    return top+(nd.gaussian_filter(top, 500/world.cell)-top)*ramp(20, 80, thick)


def ground_colour(world):
    """What the land would look like from above in late summer, unlit."""
    m, h, cell = world.maps, world.h, world.cell
    c = np.array
    rocks = c([[112, 104, 92], [138, 134, 130], [104, 102, 104], [74, 66, 63]], 'f')/255
    share = np.stack([nd.gaussian_filter((m['kind'] == k).astype('f'), 700/cell) for k in range(4)], -1)
    pic = (share@rocks)*(1+.05*noise(cell, 1.6, 5, 3)[..., None])
    till = ramp(1, 12, m.get('till', 0*h))*ramp(.4, .1, m['slope'])
    pic += (c([.50, .47, .42])-pic)*(till*.6)[..., None]
    plants = c([[28, 50, 32], [44, 62, 38], [58, 68, 44], [94, 108, 50], [84, 104, 52], [104, 112, 62],
                [118, 104, 68], [132, 122, 74], [112, 118, 66]], 'f')/255
    cover = m['cover']
    amount = np.clip(cover.sum(0), 0, 1)
    mix = (cover[..., None]*plants[:, None, None]).sum(0)/np.maximum(cover.sum(0), 1e-3)[..., None]
    mix *= (1+.04*noise(cell, 1.2, 6, 3))[..., None]
    pic += (mix-pic)*np.minimum(1, amount*1.35)[..., None]
    scar = ramp(45, 5, m['burnt'])*(m['burnt'] < 60)*(amount > .02)
    pic += (c([.30, .26, .22])-pic)*(scar*.55)[..., None]
    # Gravel where big silty rivers wander.
    bar = ramp(6e7, 5e8, m['flow'])
    near = np.clip(nd.gaussian_filter(bar, 260/cell+.4)*2.2, 0, 1)*ramp(.05, .01, m['slope'])*ramp(9, 2, m['over'])
    pic += (c([.56, .54, .50])-pic)*(near*.75)[..., None]
    snow = ramp(-7.5, -11.5, m['mean']+m['swing']*.35-.0*h+2*m['sun'])*ramp(1.15, .55, m['slope'])
    pic += (c([.93, .95, .98])-pic)*snow[..., None]
    icy = ramp(5, 25, m['ice'])
    fresh = ramp(-3, -6.5, m['mean']-.0056*m['ice'])[..., None]
    pic += ((c([.60, .68, .74])*(1-fresh)+c([.95, .97, 1.])*fresh)-pic)*icy[..., None]
    flour = np.clip(nd.gaussian_filter(icy, 5000/cell)*3, 0, 1)[..., None]
    wide = np.clip(ramp(1.5e8, 6e8, m['flow'])*.9, 0, 1)[..., None]*(m['ice'] < 5)[..., None]
    pic += (c([.30, .40, .44])*(1-flour)+c([.50, .60, .60])*flour-pic)*wide
    lake = ramp(0, .6, m['lake'])[..., None]
    pic += (c([.05, .13, .19])*(1-flour)+c([.22, .50, .54])*flour-pic)*lake
    depth = np.clip(-h, 0, 4000)
    sea = np.stack([np.interp(depth, [0, 12, 60, 300, 1500, 4000], v) for v in
                    ([.26, .16, .08, .04, .025, .02], [.46, .36, .23, .14, .09, .07], [.48, .42, .33, .24, .17, .14])], -1)
    mud = nd.gaussian_filter(np.where((m['sea'] > 0) & (nd.maximum_filter(m['flow']*(m['sea'] == 0), 3) > 2e8), 1., 0), 3500/cell)
    sea += (c([.42, .50, .47])-sea)*np.clip(mud*7, 0, .75)[..., None]
    wet = (m['sea'] > 0)[..., None]
    return np.clip(np.where(wet, sea, pic), 0, 1).astype('f')


def aerial(world, lift=1.5):
    lit, sky = light(np.maximum(surface(world), 0), world.cell, lift=lift)
    pic = ground_colour(world)
    warm, cool = np.array([1.18, 1.10, .98]), np.array([.33, .37, .45])
    lamp = lit[..., None]*warm+sky[..., None]*cool
    water = ((world.maps['sea'] > 0) | (world.maps['lake'] > 0))[..., None]
    lamp = np.where(water, 1.05, lamp)
    pic = (pic**1.9)*lamp*1.35
    pic = pic/(1+pic*.18)
    return (np.clip(pic, 0, 1)**(1/1.9)*255).astype('u1')


@njit(parallel=True, cache=True)
def _look(h, colour, water, cell, eye, right, up, ahead, span, wide, tall, sun, reach, haze):
    out = np.zeros((tall, wide, 3), np.float32)
    top = h.max()
    for y in prange(tall):
        _row(out, y, h, colour, water, cell, eye, right, up, ahead, span, wide, tall, sun, reach, haze, top)
    return out


@njit(cache=True)
def _row(out, y, h, colour, water, cell, eye, right, up, ahead, span, wide, tall, sun, reach, haze, top):
    rows, cols = h.shape
    for x in range(wide):
        a = (2*(x+.5)/wide-1)*span
        b = (1-2*(y+.5)/tall)*span*tall/wide
        d = ahead+a*right+b*up
        d = d/np.sqrt((d*d).sum())
        t, last, hit = 40., 40., False
        while t < reach:
            px, py, pz = eye[0]+t*d[0], eye[1]+t*d[1], eye[2]+t*d[2]
            if d[2] > 0 and pz > top:
                break
            c, r = px/cell-.5, py/cell-.5
            if c < 0 or r < 0 or c >= cols-1 or r >= rows-1:
                if c < -5 or r < -5 or c > cols+4 or r > rows+4:
                    break
                t += cell
                continue
            i, j = int(r), int(c)
            f, g = r-i, c-j
            z = (h[i, j]*(1-g)+h[i, j+1]*g)*(1-f)+(h[i+1, j]*(1-g)+h[i+1, j+1]*g)*f
            if pz <= z:
                if t-last > cell*.04 and t-last > t*2e-4:
                    t = (t+last)/2
                    continue
                hit = True
                break
            last = t
            t += max(cell*.12, (pz-z)*.35)
        glow = max(0., (d*sun).sum())
        hz = min(1., max(0., d[2]*2.6))
        for k in range(3):
            horizon = (.80, .84, .88)[k]+(.16, .09, .0)[k]*glow**6
            zenith = (.24, .42, .68)[k]
            out[y, x, k] = horizon+(zenith-horizon)*hz**.6
        if hit:
            for k in range(3):
                v = (colour[i, j, k]*(1-g)+colour[i, j+1, k]*g)*(1-f)+(colour[i+1, j, k]*(1-g)+colour[i+1, j+1, k]*g)*f
                if water[i, j]:
                    v = v+(out[y, x, k]*.75-v)*min(.8, .06+.8*(1+d[2])**6)
                fog = 1-np.exp(-(t/haze)*np.exp(-max(0., (pz+eye[2])*.5)/2600))
                fog = min(fog, .93)
                base = (.70, .78, .87)[k]+(.14, .06, .0)[k]*glow**4
                out[y, x, k] = v+(base-v)*fog


def view(world, east, north, height, heading, pitch=-9., wide=1280, tall=640, fov=62, haze=70_000., sun=(-.62, .42, .42)):
    """Look out from the air. Place in km, height in m above the ground."""
    from world import HEIGHT
    cell = world.cell
    h = np.maximum(surface(world), 0).astype('f8')
    s = np.array(sun)/np.linalg.norm(sun)
    lit, sky = light(h.astype('f'), cell, sun=sun, lift=1.)
    warm, cool = np.array([1.30, 1.14, .94]), np.array([.30, .36, .47])
    colour = ground_colour(world)**2.*(lit[..., None]*warm+sky[..., None]*cool)*1.4
    water = (world.maps['sea'] > 0) | (world.maps['lake'] > 0)
    a, p = np.radians(heading), np.radians(pitch)
    ahead = np.array([np.sin(a)*np.cos(p), -np.cos(a)*np.cos(p), np.sin(p)])
    right = np.array([np.cos(a), np.sin(a), 0.])
    up = np.array([-np.sin(a)*np.sin(p), np.cos(a)*np.sin(p), np.cos(p)])
    x, y = east*1000, HEIGHT-north*1000
    floor = h[int(np.clip(y/cell, 0, h.shape[0]-1)), int(np.clip(x/cell, 0, h.shape[1]-1))]
    eye = np.array([x, y, floor+height])
    pic = _look(h, colour.astype('f8'), water, cell, eye, right, up, ahead, np.tan(np.radians(fov/2)), wide, tall,
                np.array([s[0], -s[1], s[2]]), 190_000., haze)
    pic = pic*1.02
    return (np.clip(pic/(1+.12*pic), 0, 1)**(1/2.)*255).astype('u1')
