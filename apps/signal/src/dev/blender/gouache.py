"""CC0. Pack two painted sheets and eight botanical silhouettes."""
from io import BytesIO
from math import cos, sin, pi, tau
from random import uniform

from pathlib import Path
from PIL import Image, ImageDraw

SIZE = 256


def leaf(draw, root, tip, width, colour, curl=.13):
    x, y = root
    dx, dy = tip[0]-x, tip[1]-y
    length = max(1, (dx*dx + dy*dy)**.5)
    def at(t, side):
        w = (side + curl) * width * sin(pi*t)**.76 / length
        return x + dx*t - w*dy, y + dy*t + w*dx
    def tint(power):
        return tuple(min(255, int(c*power)) for c in colour)
    mid = [at(i/8, 0) for i in range(9)]
    for sign, power in [(-1, .83), (1, 1.09)]:
        draw.polygon(mid + [at(i/8, sign) for i in range(8, -1, -1)], tint(power))
        if width > 10:
            for i in range(1, 6):
                draw.line([at(i/8, 0), at(i/8+.18, sign*.85)], tint(power*1.14))
    draw.line(mid, tint(1.34), 2 if width > 15 else 1)


def herb(k):
    image = Image.new('RGBA', (192,192))
    d = ImageDraw.Draw(image)
    if k in (4, 5, 6):
        # Silhouette is the negative space between brush-shaped twig sprays.
        # The core alone has a dark continuous underpainting.
        image = Image.new('RGBA',(SIZE,SIZE))
        d = ImageDraw.Draw(image)
        if k==4:
            d.polygon([(128+cos(j*pi/17)*uniform(78,116),130+sin(j*pi/17)*uniform(67,100))
                       for j in range(34)],(69,83,60))
        for j in range([22,9,5][k-4]):
            angle = j*2.4 if k==4 else uniform(-2.87,-.33)
            root = (128,128 if k==4 else 232)
            reach = uniform(77,122) if k==4 else uniform(107,213)
            tip = (128+cos(angle)*min(119,reach),root[1]+sin(angle)*reach)
            bend = (128+(tip[0]-128)*.51+uniform(-16,16),(root[1]+tip[1])*.5+9)
            d.polygon([(126,root[1]),bend,tip,(bend[0]+2,bend[1]),(130,root[1])],(67,62,47))
            for i in range(16):
                t = uniform(.14,.98)
                x = (1-t)**2*128+2*t*(1-t)*bend[0]+t*t*tip[0]
                y = (1-t)**2*root[1]+2*t*(1-t)*bend[1]+t*t*tip[1]
                a = angle+(-1 if i%2 else 1)*uniform(.42,1.37)
                length = uniform(23,51)*(1-.37*t)
                tone = uniform(85,142)+(k-4)*16+(128-y)*.17
                c = (tone,tone+9,tone*.61)
                leaf(d,(x,y),(x+length*cos(a),y+length*sin(a)),length*uniform(.16,.42),c)
        return image
    elif k == 7:
        leaf(d, (96,191), (89,1), 66, (110,169,63))
        d.polygon([(96,191),(101,122),(98,73),(96,123),(90,157)],(42,44,32))
        d.line([(98,89),(97,71),(93,43)],(54,63,40),2)
    elif k == 9:
        for i,x in enumerate((11,168,39,127,83,182,56,143,101)):
            y = (64,51,29,17,8,105,73,62,54)[i]
            base = 96+(x-96)*.25
            side = (1 if x>96 else -1)
            def blade(t,w):
                return (base+(x-base)*t*t+sin(i*4)*t*(1-t)*57+w*(1-t)**.68,
                        191+(y-191)*t-29*side*t*(1-t))
            width = 7+3*cos(i*2)
            tone = [(24,58,66),(49,106,82),(107,154,83)][i%3]
            d.polygon([blade(j/14,-width) for j in range(15)]+
                      [blade(j/14,width) for j in range(14,-1,-1)],tone)
            d.line([blade(j/14,width*.56) for j in range(3+i%3,14)],(232,194,88),2)
    elif k == 11:
        d.pieslice((6,6,186,186),26,358,(112,164,50))
        for i in range(18):
            a = .55+i*.316
            leaf(d,(96,96),(96+88*cos(a),96+88*sin(a)),7,(129,178,61))
    elif k == 13:
        # A notched, heart-shaped ivy blade. Overpaint its two halves
        # separately so the vein can catch light even in the cave.
        for sign,colour in [(-1,(118,131,56)),(1,(79,106,58))]:
            rim = [(96+sign*x,y) for x,y in [(0,167),(18,184),(51,179),(78,157),
                    (83,133),(74,95),(53,72),(34,57),(0,5)]]
            d.polygon(rim,colour)
            d.line(rim,(38,51,29),4)
            for x,y in [(69,151),(74,111),(54,83),(34,55)]:
                d.line([(96,y+17),(96+sign*x*.64,y+12),(96+sign*x,y-3)],(160,160,79),2)
        d.line([(96,175),(95,77),(96,9)],(188,174,88),3)
    elif k == 12:
        # Irregular cupped petals, with a fold from the throat and
        # only a partial return around each rolled edge.
        for i in range(7):
            a = i*tau/7+.09*sin(i*7+k)
            reach = 76+12*cos(i*4+k)
            def petal(t,w):
                r = reach*t
                s = w*sin(pi*t)**.48+12*t*t
                return 96+r*cos(a)-s*sin(a),101+.91*(r*sin(a)+s*cos(a))
            rim = [petal(j/16,-24) for j in range(17)]+[petal(j/16,30) for j in range(16,-1,-1)]
            d.polygon(rim,(255,169+i*4,202))
            d.line(rim[6:19+i%5],(68,43,48),3)
            d.polygon([petal(.15,-7),petal(.45,-3),petal(.72+.12*cos(i),7),
                       petal(.39,3)],(91,44,53))
        d.ellipse((75,81,117,120),(255,186,30),(74,46,34),3)
        d.ellipse((81,86,105,99),(255,232,63))
    return image.resize((SIZE,SIZE),Image.Resampling.NEAREST)


def atlas(folder):
    canvas = Image.new('RGBA', (SIZE*4, SIZE*4))
    def put(k, tile):
        canvas.paste(tile, (k%4*SIZE,k//4*SIZE))
    art = Path(__file__).parents[3]/'art'
    for name, slots in [('atlas', (0,1,2,3)), ('nature', (14,15,10,8))]:
        sheet = Image.open(art/(name+'.webp')).resize((SIZE*2,SIZE*2), Image.Resampling.LANCZOS)
        for i,k in enumerate(slots):
            x,y = i%2*SIZE,i//2*SIZE
            put(k, sheet.crop((x,y,x+SIZE,y+SIZE)))
    for k in (4,5,6,7,9,11,12,13):
        put(k, herb(k))
    stream = BytesIO()
    canvas.save(stream,format='WEBP',quality=79,method=6)
    (folder/'colour.webp').write_bytes(stream.getvalue())
    return stream.getvalue()
