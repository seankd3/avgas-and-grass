"""Air: temperature and the snow and rain that storms leave on the land.

Air columns ride the prevailing winds in from the sea. Warm water loads them,
and a column that must climb into thinner, colder air can hold less and drops
the rest, some of it blown past the ridge. The far side gets what is left. The
same rule makes the wet southern coast, the dry interior and the polar desert
without naming any of them.
"""
import numpy as np
import torch
import torch.nn.functional as F
from scipy import ndimage as nd
from world import HEIGHT, axes, ramp, resample, shape_of

CELL = 2000
LAPSE = .0056
# (blowing toward degrees from north, share of the year's storms, vigour)
WINDS = [(345, .30, 1.15), (15, .22, 1.), (315, .14, 1.), (50, .17, .85), (85, .1, .7), (195, .07, .45)]


def sea_level_temperature(cell):
    """Mean annual, before the sea's influence is known."""
    _, north = axes(cell)
    return 9.6-.066*north


DEV = 'cuda' if torch.cuda.is_available() else 'cpu'


def weather(h, cell, sea=0., chill=0.):
    """Annual means on the grid of `h`: temperature at the surface, half the
    summer-to-winter swing and precipitation in metres of water a year."""
    ground = resample(h, shape_of(CELL), 1)
    ground = np.maximum(ground, sea)
    land = resample((h > sea).astype('f'), shape_of(CELL), 1)
    base = np.broadcast_to(sea_level_temperature(CELL), ground.shape)-chill
    # Sea ice seals the northern water and starves the winds that cross it.
    open_water = (1-land)*ramp(-13, -4, base)
    smooth = nd.gaussian_filter(ground, 1.)
    rows, cols = ground.shape
    turn, share, vigour = (torch.tensor(x, device=DEV)[:, None, None, None] for x in zip(*WINDS))
    turn = torch.deg2rad(turn.float())
    # Every wind marches one cell at a time across its own copy of the map.
    r, c = torch.meshgrid(torch.arange(rows, device=DEV), torch.arange(cols, device=DEV), indexing='ij')
    grid = torch.stack([(c-torch.sin(turn[:, 0]))*2/(cols-1)-1, (r+torch.cos(turn[:, 0]))*2/(rows-1)-1], -1)

    def march(a):
        return F.grid_sample(a, grid, padding_mode='border', align_corners=True)

    land, open_water, room = (torch.tensor(np.ascontiguousarray(x), device=DEV, dtype=torch.float32)[None, None]
                              for x in (land, open_water, np.exp(.062*(base-LAPSE*smooth))*22))
    room = room*vigour
    sea_here = land < .5
    air = room*torch.where(sea_here, .8, .25)
    breath = sea_here.float().expand_as(room)
    falling = torch.zeros_like(air)
    for _ in range(int(1.5*HEIGHT/CELL)):
        air, falling, breath = march(torch.stack([air, falling, breath], 1)[:, :, 0]).split(1, 1)
        breath = (breath+(1-land)*(1-breath)*.2)*(1-.021*land)
        air = air+open_water*torch.clamp(room*.86-air, min=0)*.13+land*torch.clamp(room*.45-air, min=0)*.012
        shed = torch.clamp(air-room*.8, min=0)*.75+air*.009*(.4+land)
        air = air-shed
        falling = falling+shed
        fallen = falling*.42
        falling = falling-fallen
    rain, marine = ((share*x).sum((0, 1)).cpu().numpy() for x in (fallen, breath))
    rain = nd.gaussian_filter(rain, .7)*2.7
    swing = 24-18.5*np.clip(marine, 0, 1)**.7
    warmth = base+1.4*(marine-.35)
    warmth, swing, rain = (resample(x, h.shape) for x in (warmth, swing, rain))
    air_height = np.maximum(h, sea)
    return warmth-LAPSE*(air_height-sea), swing, np.maximum(rain, .15)


def snow_budget(mean, swing, rain):
    """Snowfall and possible melt, metres of ice a year, from degree days."""
    snow, melt = np.zeros_like(mean), np.zeros_like(mean)
    for month in range(12):
        t = mean-swing*np.cos(2*np.pi*(month+.5)/12)
        snow += rain/12*ramp(2.5, -1.5, t)
        # Spread of daily temperature about the monthly mean.
        warm = np.where(t > 6, t, 1.8*np.log1p(np.exp(np.clip(t/1.8, -20, 20))))
        melt += warm*30.4*.0062
    return snow/.9, melt/.9
