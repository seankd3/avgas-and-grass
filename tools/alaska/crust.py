"""Plates: a thin viscous sheet squeezed by an ocean plate.

The crust is a sheet whose strength falls as it strains, after England and
McKenzie (1982). At each step the velocity minimises viscous work less the work
done by thick crust spreading under its own weight. The ocean plate drags the
southern margin, dives beneath it along the trench, scrapes an accretionary
wedge off, melts at depth into a volcanic arc and jams a thick block into one
part of the coast. Mountains, basins, faults and escape toward the west follow
from the solution.
"""
import numpy as np
import torch
from scipy import ndimage as nd, sparse as sp
from world import axes, noise, ramp, shape_of

CELL = 2000
AIRY = 1-2800/3300
SEA_CRUST = 31_500.  # crust that floats with its top at sea level
ISLES = 3.1  # extra melt where the arc stands in open ocean
PINCH = 3.0  # reach of one pocket of melt, km


def trench(east):
    """Northing of the trench, km."""
    t = east/208
    return -17+38*t**1.25+6*np.sin(t*5.1+.4)


def relax(A, b, x, tolerance=1e-5, most=6000):
    """Conjugate gradients on the GPU, started from the last answer."""
    dev = 'cuda' if torch.cuda.is_available() else 'cpu'
    A = A.tocsr()
    M = torch.sparse_csr_tensor(torch.tensor(A.indptr), torch.tensor(A.indices),
                                torch.tensor(A.data), size=A.shape, device=dev)
    b, x = (torch.tensor(t, device=dev, dtype=torch.float64) for t in (b, x))
    inverse = 1/torch.tensor(A.diagonal(), device=dev)
    r = b-M@x
    z = inverse*r
    p, rz = z.clone(), r@z
    stop = tolerance*tolerance*(b@(inverse*b))
    for i in range(most):
        q = M@p
        a = rz/(p@q)
        x += a*p
        r -= a*q
        z = inverse*r
        new = r@z
        if i % 50 == 49 and new < stop:
            break
        p = z+new/rz*p
        rz = new
    relax.steps = i+1
    return x.cpu().numpy()


class Crust:
    def __init__(self, seed):
        self.seed, self.rng = seed, np.random.default_rng([seed, 77])
        e, n = np.broadcast_arrays(*axes(CELL))
        self.e, self.n = e, n
        self.shape = shape_of(CELL)
        wander = noise(CELL, 46, seed+1, 3)
        ragged = noise(CELL, 34, seed+2, 4)
        self.from_trench = n-trench(e)

        # The continent as assembled: an Arctic block, an interior of welded
        # old arcs and a southern belt of late arrivals, joined at sutures.
        # Open sea lies along the whole west, so no range is cut by the map's edge.
        west = 36+21*np.sin((n-118)/29)+9*ragged+108*ramp(122, 56, n)+42*ramp(172, 216, n)
        inland = np.minimum.reduce([e-west, 262+4*wander-n, self.from_trench-17+5*ragged])
        self.continent = ramp(-14, 12, inland)
        self.S = 9_000+(24_700+1_100*wander)*self.continent
        # Shallow Arctic and Bering shelves are drowned continent.
        shelf = ramp(120, 190, n)*(1-self.continent)
        self.S += shelf*(21_300-5_500*ramp(240, 275, n)-8_500*ramp(74, 44, e)*ramp(176, 206, n))
        self.north_suture = 222+6*np.sin(e/37+1)+3*wander
        self.south_suture = 92+19*np.exp(-((e-128)/46)**2)+3*wander
        arctic = ramp(-5, 5, n-self.north_suture-11)
        self.strength = 1+1.6*arctic+.45*noise(CELL, 27, seed+3, 2)*(1-arctic)
        interior = ramp(6, 20, n-self.south_suture)*ramp(6, 18, self.north_suture-n)
        self.strength += 2.*interior
        for line, width, depth in [(self.north_suture, 9, .72), (self.south_suture, 5, .8),
                                   (148+.13*(e-100)+2*wander, 3, .22)]:
            self.strength *= 1-depth*np.exp(-((n-line)/width)**2)
        self.strength = np.maximum(self.strength, .22)+1.5*(1-np.maximum(self.continent, shelf))
        self.damage = np.zeros(self.shape)
        self.fold = np.zeros(self.shape)
        self.u = self.v = np.zeros(self.shape)
        self.rate = np.full(self.shape, 1e-16)
        # Melt gathers in pockets along the arc. Each builds its own island
        # and later its own volcano, with straits between.
        self.hearths, at = [], self.rng.uniform(5, 9)
        while at < 206:
            self.hearths.append(at)
            at += self.rng.uniform(9, 15) if at < 120 else self.rng.uniform(10, 17)
        # Toward the mainland the pockets merge into one long peninsula.
        self.pocket = np.max([np.exp(-((e-at)/(PINCH+6*ramp(78, 116, at)))**2) for at in self.hearths], 0)
        # Sea floor arrives in thick and thin patches. Thick ones pile up into
        # outer islands and thin ones leave sounds between them.
        self.scraped = np.clip(1+.75*noise(CELL, 30, seed+9, 2), .15, 2.3)
        self._operators()

    def _operators(self):
        rows, cols = self.shape
        def diff(n):
            return sp.diags([-np.ones(n-1), np.ones(n-1)], [0, 1], shape=(n-1, n))/CELL
        def mean(n):
            return sp.diags([.5*np.ones(n-1), .5*np.ones(n-1)], [0, 1], shape=(n-1, n))
        dx = sp.kron(mean(rows), diff(cols), 'csr')
        dy = -sp.kron(diff(rows), mean(cols), 'csr')
        zero = sp.csr_matrix(dx.shape)
        self.exx = sp.hstack([dx, zero], 'csr')
        self.eyy = sp.hstack([zero, dy], 'csr')
        self.exy = sp.hstack([dy, dx], 'csr')*.5
        self.to_corner = sp.kron(mean(rows), mean(cols), 'csr')
        # A checkerboard would strain nothing at the corners. Give it a cost.
        check = sp.kron(diff(rows), diff(cols), 'csr')*CELL
        self.check = sp.block_diag([check, check], 'csr')

    def solve(self, plate, coupling, drift=0.):
        """Velocity in m/yr. `plate` is (east, north) motion of the ocean."""
        n = self.shape[0]*self.shape[1]
        # Pressure is relative to ordinary crust, which waits beyond the map.
        P = self.to_corner@(.5*2800*9.81*AIRY*(self.S**2-34_500.**2)).ravel()
        weak = self.strength/(1+2.2*self.damage)
        # Drag on the base: the ocean plate in the south, a fixed Arctic.
        hold = 6e10*ramp(-14, 0, self.n-self.north_suture-34)
        # While the northern ocean closed, it hauled the interior north.
        haul = 5e10*ramp(2, -12, self.n-self.north_suture)*ramp(8, 30, self.from_trench) if drift else 0.
        mantle = haul+2.5e9+2.2e10*(1-self.continent)*ramp(30, 60, self.from_trench)
        cu = coupling+hold+mantle
        cv = coupling+hold+mantle
        rhs_u = coupling*plate[0]
        rhs_v = coupling*plate[1]+haul*drift
        x = np.concatenate([self.u.ravel(), self.v.ravel()])
        for _ in range(3):
            # Glen-like creep with n = 3.
            rate = self.to_corner@self.rate.ravel()
            eta = (self.to_corner@weak.ravel())*5.5e22*(rate/1e-15*1.2+.05)**-.55
            eta = np.maximum(eta, 2.5e21)*35_000/3.156e7  # depth integrated, years
            D = sp.diags(eta)
            A = 4*(self.exx.T@D@self.exx+self.eyy.T@D@self.eyy+self.exy.T@D@self.exy)
            A = A+2*(self.exx.T@D@self.eyy+self.eyy.T@D@self.exx)
            A = A+self.check.T@sp.diags(np.tile(eta, 2))@self.check*.5
            A = A*CELL**2+sp.diags(np.concatenate([cu.ravel(), cv.ravel()]))*CELL**2
            b = (self.exx+self.eyy).T@P*CELL**2
            b = b+np.concatenate([rhs_u.ravel(), rhs_v.ravel()])*CELL**2
            x = relax(A, b, x)
            exx, eyy, exy = self.exx@x, self.eyy@x, self.exy@x
            corner = np.sqrt(exx**2+eyy**2+exx*eyy+exy**2)/3.156e7
            grid = corner.reshape(self.shape[0]-1, -1)
            self.rate = np.pad(grid, ((0, 1), (0, 1)), 'edge')
        self.u, self.v = x[:n].reshape(self.shape), x[n:].reshape(self.shape)

    def _carry(self, a, years):
        r, c = np.indices(self.shape)
        # Ocean floor dives at the trench instead of riding over the land.
        dive = ramp(8, 24, self.from_trench)*years/CELL
        at = [r+self.v*dive, c-self.u*dive]
        return nd.map_coordinates(a, at, order=1, mode='nearest')

    def advance(self, years, plate, jam, eroded, arc=1., drift=0., sink=0.):
        """Move the crust. Returns metres of tectonic thickening."""
        self.S = np.maximum(6_000, self.S-eroded)
        x = self.from_trench
        jammed = np.exp(-((self.e-146)/29)**2)
        grip = (.1+1.1*jam*jammed)*ramp(44, 14, x)
        self.solve(plate, 7e10*grip, drift)
        parts, dt = max(1, int(np.ceil(np.hypot(self.u, self.v).max()*years/CELL/.4))), years
        before = self.S.copy()
        for _ in range(parts):
            div = np.gradient(self.u, CELL, axis=1)-np.gradient(self.v, CELL, axis=0)
            div *= ramp(8, 24, self.from_trench)
            # The jammed block is a thick plateau, and the plate keeps bringing it.
            arriving = 24_000*jam*jammed*ramp(20, 6, x)
            self.S = np.maximum(self.S, arriving)
            self.S = self._carry(self.S, dt/parts)*np.exp(-np.clip(div*dt/parts, -.2, .2))
            self.damage = self._carry(self.damage, dt/parts)
            self.fold = self._carry(self.fold, dt/parts)
        strain = self.rate*3.156e7*years
        self.damage = np.clip(self.damage+nd.gaussian_filter(strain, .6)*1.1, 0, 2.2)*np.exp(-years/14e6)
        self.fold = self.fold+np.minimum(strain, .2)
        # Scrapings pile up behind the trench. Melt rises where the slab is
        # about 100 km down; the jammed block flattens the slab and stops it.
        pace = np.hypot(*plate)/.011
        wedge = np.exp(-((x-25)/9)**2)*(.2+.85*ramp(58, 128, self.e))*self.scraped
        self.arc_at = 61+16*jammed
        melt = np.exp(-((x-self.arc_at)/6.5)**2)*(1-.93*np.exp(-((self.e-150)/27)**2))*ramp(212, 170, self.e)
        basin = np.exp(-((x-45)/7.5)**2)*(1-jammed)
        grown = pace*years*1e-3*(1.35*wedge+arc*.95*melt*(1+ISLES*ramp(130, 96, self.e))*self.pocket-.12*basin)
        # Late on, the plate drags the outer coast down and drowns its valleys.
        grown = grown-pace*years*1e-3*sink*np.exp(-((x-42)/13)**2)*ramp(70, 110, self.e)
        # The far north-west stretches and founders, so the sea closes the map.
        grown = grown-years*1.1e-3*ramp(34, 10, self.e)*ramp(168, 196, self.n)
        self.S = np.clip(self.S+grown, 6_000, 72_000)
        # The slab hauls down the trench itself.
        return self.S-before

    def height(self):
        return AIRY*(self.S-SEA_CRUST)
