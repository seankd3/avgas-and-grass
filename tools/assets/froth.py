"""Draws public/textures/water/froth.webp: python tools/assets/froth.py (a few minutes).

Red is the net that foam breaks into, green the bubbles in it and blue plain
noise. Every channel is spread evenly from 0 to 1, so that cutting one at 1 - a
covers a share a of the water.
"""
import numpy as np
from PIL import Image
n=512
Y,X=np.mgrid[0:n,0:n]/n
def noise(f,seed):
    g=np.random.default_rng(seed).random((f,f)); x=X*f; y=Y*f
    i=x.astype(int)%f; j=y.astype(int)%f; u=x%1; v=y%1; u=u*u*u*(u*(u*6-15)+10); v=v*v*v*(v*(v*6-15)+10)
    a=g[j,i];b=g[j,(i+1)%f];c=g[(j+1)%f,i];d=g[(j+1)%f,(i+1)%f]
    return (a*(1-u)+b*u)*(1-v)+(c*(1-u)+d*u)*v
def fbm(f,seed,o=4): return sum(noise(f*2**k,seed+k)*.5**k for k in range(o))/sum(.5**k for k in range(o))
def cells(count,seed,wx,wy):
    q=np.random.default_rng(seed); c=q.random((count,2)); x=(X+wx)%1; y=(Y+wy)%1
    f1=np.full((n,n),9.);f2=f1.copy(); size=q.random(count); own=np.zeros((n,n))
    for k in range(count):
        dx=np.abs(x-c[k,0]);dx=np.minimum(dx,1-dx);dy=np.abs(y-c[k,1]);dy=np.minimum(dy,1-dy);d=np.hypot(dx,dy)
        m=d<f1; f2=np.where(m,f1,np.minimum(f2,d)); own=np.where(m,size[k],own); f1=np.where(m,d,f1)
    s=np.sqrt(count); return f1*s,f2*s,own
def eq(a): 
    o=np.argsort(a.ravel()); e=np.empty(n*n); e[o]=np.linspace(0,1,n*n); return e.reshape(n,n)
wx=.05*(fbm(4,1)-.5)+.012*(fbm(18,9)-.5); wy=.05*(fbm(4,31)-.5)+.012*(fbm(18,39)-.5)
f1,f2,o=cells(46,5,wx*2,wy*2); g1,g2,p=cells(420,6,wx,wy)
wall=np.exp(-((f2-f1)/(.10+.32*fbm(5,50)))**1.0); small=np.exp(-((g2-g1)/.22))
h1,h2,s=cells(3600,7,wx*.3,wy*.3)
bub=np.exp(-((h2-h1)/.3))
lace=wall*1.0+.42*small*(.35+wall)+.16*bub+.55*(fbm(3,70)-.5)
R=eq(lace); 
ring=np.exp(-((h1-(.22+.25*s))/.07)**2)+.8*np.exp(-((g1-(.2+.25*p))/.05)**2)
G=eq(ring+.25*fbm(30,80)); B=eq(fbm(8,90,5))
im=np.stack([R,G,B],-1)
Image.fromarray((im*255+.5).astype('uint8')).save('public/textures/water/froth.webp',quality=88,method=6)
