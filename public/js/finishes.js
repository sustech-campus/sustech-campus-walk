import { spillway, waterSurface, waterUniforms } from './water.js?v=42.1';
import { atmosphere } from './lighting.js';
import { projection } from './grid.js?v=42.1';
import { softenTrees } from './trees.js';

const siteFunctions = /* glsl */ `
  varying vec3 vSite;
  ${waterUniforms}
  uniform sampler2D campusField, lampField;
  uniform sampler2D occlusion,detailAtlas;
  uniform sampler2D siteNoise;
  uniform float layerBias;
  uniform sampler2D reliefAtlas, wallBase;
  uniform float reliefBlend, compactMode;

  // Red is signed brightness variation. The last two components store
  // the signed tangent-plane slope used by the near-field shading.
  vec3 materialAt(vec2 xy,vec2 tile) {
    vec2 dx=dFdx(xy),dy=dFdy(xy);
    float footprint=max(length(dx),length(dy));
    float inset=clamp(footprint*.68,.001,.24);
    vec2 local=clamp(fract(xy),vec2(inset),vec2(1.-inset));
    vec2 uv=(tile+local)*.5;
    float fade=1.-smoothstep(.16,.46,footprint);
    float detail=reliefBlend*(1.-smoothstep(.012,.092,footprint));
    float coarse=0.;
    if(detail<1.)coarse=textureGrad(detailAtlas,uv,dx*.5,dy*.5).r-.5;
    if(detail<=0.)return vec3(coarse*fade,0.,0.);
    vec3 r=textureGrad(reliefAtlas,uv,dx*.5,dy*.5).rgb;
    float y=dot(r,vec3(.299,.587,.114));
    return vec3(mix(coarse,y-.5,detail)*fade,(r.rb-y)*detail);
  }
  // A single R8 sampler adds four 2K source finishes. Differentiate
  // before wrapping so a repeated course never sees a false mip seam.
  uniform sampler2D surfaceAtlas;
  uniform float surfaceBlend;
  float surfaceGrain(vec2 xy,vec2 tile,float fallback){
    if(surfaceBlend<=0.)return fallback;
    vec2 dx=dFdx(xy),dy=dFdy(xy);
    float footprint=max(length(dx),length(dy));
    float weight=surfaceBlend*(1.-smoothstep(.006,.05,footprint));
    if(weight<=0.)return fallback;
    vec2 inset=clamp(.76*(abs(dx)+abs(dy)),vec2(.0006),vec2(.13));
    vec2 uv=(tile+clamp(fract(xy),inset,1.-inset))*.5;
    float value=textureGrad(surfaceAtlas,uv,.5*dx,.5*dy).r-.5;
    return mix(fallback,value,weight);
  }
  float textureDetail(vec2 xy,vec2 tile){return materialAt(xy,tile).x;}
  float grain(vec2 p) {
    vec2 uv=p/256.;
    return textureGrad(siteNoise,fract(uv),dFdx(uv),dFdy(uv)).r;
  }
  float seed(vec2 p){
    vec3 a=fract(vec3(p.xyx)*.1031);
    a+=dot(a,a.yzx+33.33);
    return fract((a.x+a.y)*a.z);
  }
  vec2 siteUV(vec2 xz){return (xz+vec2(${1.25 - projection.west},${1.25 - projection.north}))/vec2(${projection.width}.,${projection.height}.);}
  float edgeFade(vec2 uv){
    vec2 edge=min(uv,1.-uv);
    return smoothstep(.0,.038,min(edge.x,edge.y));
  }
  // Trace the outgoing ray against the site's roof and canopy height
  // field. Reflected elevations follow the actual parallax of the drone.
  // Fixed LOD for the probe avoids divergent derivatives at roof edges.
  vec3 bounceAt(vec3 ray,float depth,vec3 fallback){
    vec3 p=vSite+ray*depth;
    vec2 uv=siteUV(p.xz);
    vec2 proxy=textureLod(campusField,uv,0.).rg;
    float wall=smoothstep(.66,.91,proxy.g);
    float tree=smoothstep(.25,.47,proxy.g)*(1.-wall);
    float cover=smoothstep(-1.4,2.4,proxy.r*255.-p.y)*edgeFade(uv);
    float strata=.8+.2*cos(p.y*1.57);
    vec3 tone=mix(vec3(.116,.109,.092),vec3(.225,.258,.271)*strata,wall);
    tone=mix(tone,vec3(.029,.071,.038),tree);
    if(lightMode>.5){
      tone*=lightMode>1.5 ? vec3(.105,.15,.23) : vec3(.58,.45,.41);
      tone+=textureLod(lampField,uv,1.).rgb*lamps*.166;
    }
    return mix(fallback,tone,cover*.82);
  }
  // Integrate a periodic window or brick mask over the pixel footprint.
  // Its mean coverage stays constant when thin details recede below one pixel.
  vec2 intervalIntegral(vec2 a,vec2 w){
    return floor(a)*w+min(fract(a),w);
  }
  float pane(vec2 p,vec2 extent){
    vec2 a=max(vec2(.006),1.16*fwidth(p));
    vec2 start=fract(p)-(.5-extent)-.5*a;
    vec2 w=2.*extent;
    vec2 mask=clamp((intervalIntegral(start+a,w)-intervalIntegral(start,w))/a,0.,1.);
    mask=mix(mask,w,smoothstep(vec2(.55),vec2(1.55),a));
    return mask.x*mask.y;
  }
  vec3 occupancy(vec2 bay){
    float cluster=seed(floor(bay/vec2(3.,1.)));
    float shade=seed(floor(bay));
    float on=smoothstep(.45,.76,cluster*.56+shade*.44);
    vec3 bulb=mix(vec3(1.,.57,.276),vec3(.65,.82,1.),smoothstep(.61,.95,shade));
    float strength=lamps*2.15;
    return strength*bulb*mix(on*(.38+cluster*.87),.24,smoothstep(.75,2.,length(fwidth(bay))));
  }
  uniform sampler2D facadeImage;
  uniform vec4 facadePlane;
  uniform mat4 facadeCamera;
  uniform float facadeMix;
  // The 3D White Noise node uses the lookup3 finalizer on the three float
  // bit patterns. Keep panel and blind variation fixed in building space.
  uint paneHashStep(uint a,uint b,uint shift){
    return (a^b)-((b<<shift)|(b>>(32u-shift)));
  }
  float paneNoise(vec3 cell){
    if(compactMode>.5)return seed(cell.xy+cell.z*.71);
    uvec3 v=floatBitsToUint(cell)+uvec3(0xdeadbf08u);
    v.z=paneHashStep(v.z,v.y,14u);
    v.x=paneHashStep(v.x,v.z,11u);
    v.y=paneHashStep(v.y,v.x,25u);
    v.z=paneHashStep(v.z,v.y,16u);
    v.x=paneHashStep(v.x,v.z,4u);
    v.y=paneHashStep(v.y,v.x,14u);
    v.z=paneHashStep(v.z,v.y,24u);
    return float(v.z)/4294967296.;
  }
  vec3 glazing(vec3 current,vec3 direct,vec3 tint,vec4 film,vec3 eye,vec3 wn,vec2 aligned,float dist){
    // Cross(world up, normal) matches the horizontal axis of the Blender
    // node graph even on oblique wings. The preview has no panel UV.
    vec3 tangent=vec3(wn.z,0.,-wn.x);
    vec2 wall=vec2(dot(vSite,tangent),vSite.y);
    vec2 bay=dot(abs(aligned),vec2(1.))>.00001 ? aligned : wall*vec2(.602,.255);
    float pixel=length(fwidth(bay));
    float nearView=1.-smoothstep(.055,.37,pixel);
    float tone=mix(.5,paneNoise(floor(vec3(bay,dot(wn,vSite)))),nearView);
    // Different panel spans produce different curvatures. Differentiate
    // the master's sine-shaped camber rather than warping an entire window.
    vec2 density=clamp(fwidth(bay)/max(vec2(.00001),fwidth(wall)),vec2(.05),vec2(3.));
    vec2 phase=fract(bay)*3.14159;
    vec2 slope=3.14159*density*cos(phase)*sin(phase.yx);
    float amplitude=mix(.0052,.00145,clamp((density.x-.55)/1.3,0.,1.));
    vec2 warp=-.82*amplitude*(tone-.44)*slope*nearView;
    vec3 micro=normalize(wn+tangent*warp.x+vec3(0.,warp.y,0.));
    float incidence=clamp(abs(dot(micro,eye)),0.,1.);
    float g=sqrt(1.295225+incidence*incidence);
    float rs=(g-incidence)/(g+incidence);
    float rp=(incidence*(g+incidence)-1.)/(incidence*(g-incidence)+1.);
    float fresnel=.5*rs*rs*(1.+rp*rp);
    vec3 ray=reflect(eye,micro);
    // Simple Principled materials have no interior or Low-E node group.
    bool basic=abs(film.a-43./255.)<.0009;
    bool railing=film.a<.08;
    float filmStrength=film.a*(1.+(tone-.5)*(basic ? .06 : .42));
    float f=mix(filmStrength,1.,fresnel);
    vec3 reflected=skyFiltered(ray,1.4+1.7*tone)*mix(.106,1.,smoothstep(-.16,.22,ray.y));
    if(compactMode<.5)reflected=bounceAt(ray,127.,reflected);
    reflected=bounceAt(ray,64.,reflected);
    reflected=bounceAt(ray,31.,reflected);
    reflected=bounceAt(ray,14.,reflected);
    float live=0.;
    if(facadeMix>.0 && dist<132.){
      float planeError=abs(dot(facadePlane,vec4(vSite,1.)));
      float parallel=abs(dot(facadePlane.xyz,wn));
      // Use the same cached render for stepped upper floors. Project a
      // point along the reflected ray for parallax on the offset panes.
      float weight=(1.-smoothstep(.42,clamp(dist*.18,1.8,6.),planeError))
                   *smoothstep(.991,.9997,parallel);
      if(weight>.001){
        vec4 positionInMirror=facadeCamera*vec4(vSite+ray*24.,1.);
        vec2 uv=positionInMirror.xy/max(.01,positionInMirror.w)*.5+.5;
        vec2 edge=min(uv,1.-uv);
        live=facadeMix*weight*smoothstep(.005,.068,min(edge.x,edge.y))
             *step(.1,positionInMirror.w)*(1.-smoothstep(74.,132.,dist));
        // Convert the roughness lobe to a screen footprint. The master's
        // dust mask adds up to .043 roughness in long vertical streaks.
        float streak=grain(wall*vec2(4.44,.342));
        float dust=.043*smoothstep(.57,.94,streak)*nearView;
        vec2 range=film.r<.50 ? vec2(.029,.054) : vec2(.038,.082);
        if(film.a>.19)range=vec2(.030,.066);
        if(film.a<.12)range=vec2(.055,.103);
        float rough=mix(range.x,range.y,tone)+dust;
        if(basic)rough=.104+.65*dust;
        vec2 pixels=vec2(textureSize(facadeImage,0));
        float lod=log2(1.+max(pixels.x,pixels.y)*rough*rough*.86);
        vec3 encoded=textureLod(facadeImage,uv,lod).rgb;
        vec3 scene=.5*encoded/max(vec3(.022),1.-encoded);
        reflected=mix(reflected,scene,live);
      }
    }
    reflected+=(1.-lamps)*vec3(.83,.64,.45)*pow(max(0.,dot(sunDir,ray)),150.);
    vec3 transmission=mix(film.rgb*(1.+.106*(tone-.5)),vec3(.979,.993,1.),fresnel);
    if(railing)return reflected*transmission*vec3(.36,.53,.61)+tint*.055;
    // Doors and office windows have independent physical panel and room
    // grids. First set the blinds 46 cm back, then reveal deeper partitions.
    vec2 offset=vec2(dot(eye,tangent),eye.y);
    vec2 interior=wall+.46*offset/max(.27,incidence);
    vec2 rooms=interior*vec2(.29,.25);
    float visible=1.-smoothstep(.07,.28,length(fwidth(rooms)));
    float room=paneNoise(vec3(floor(rooms),0.));
    vec3 behind=mix(tint*.064+.003,tint*.194+.012,mix(.5,room,visible));
    float y=fract(rooms.y);
    // The master's blinds only start above 3.8 m in object space. Look
    // up the building's sill elevation instead of using a common sea level.
    vec2 baseUV=siteUV(vSite.xz)-vec2(1.25/2000.,1.25/2200.);
    float base=textureLod(wallBase,baseUV,0.).r*63.75+14.;
    float aboveLobby=mix(1.,smoothstep(3.72,3.88,vSite.y-base),reliefBlend*step(15.,base));
    float veil=step(1.59-room,y)*aboveLobby;
    float slats=sin(interior.y*51.)*(1.-smoothstep(.02,.115,fwidth(interior.y)));
    behind=mix(behind,vec3(.168,.172,.162),mix(.053*aboveLobby,veil*(.413+.078*slats),visible));
    // The blue-grey laminate has a separate interior attenuation node
    // and a dimmer soffit colour, in addition to its exterior coating.
    bool laminated=abs(film.a-35./255.)<.0009;
    vec3 innerFilm=laminated ? vec3(.38,.52,.68) : vec3(1.);
    vec3 soffit=laminated ? vec3(.225,.199,.167) : vec3(.405,.35,.284);
    behind=mix(behind,soffit,.37*step(.935,y)*step(room,.12)*visible);
    float divider=(wall.x+1.24*offset.x/max(.23,incidence))*.287;
    float reveal=step(fract(divider),.062)*visible;
    behind*=mix(vec3(.913,.957,.972),vec3(.392,.427,.468),reveal)*vec3(.834,.92,.925);
    behind*=.74*mix(.68,1.,clamp((incidence-.09)/.7,0.,1.))*mix(.878,1.053,tone);
    behind*=innerFilm;
    vec3 panel=mix(behind*mix(1.,.13,lamps),reflected*transmission,f);
    if(basic){
      // The uncoated windows use Principled with a median metallic of
      // about 0.4. The specular hue comes from the glass itself.
      vec3 specular=mix(vec3(.04),tint,.40);
      specular=mix(specular,vec3(1.),pow(1.-incidence,5.));
      panel=.35*current*(1.-fresnel)+reflected*specular;
    }
    // Suppress horizon leaks from the height proxy under the soffit.
    float openSky=smoothstep(.10,.81,ray.y)+smoothstep(.87,.98,dot(sunDir,ray));
    float covered=(1.-smoothstep(40.,230.,dist))*(1.-clamp(openSky,0.,1.))*(1.-fresnel);
    // On folded walls the secondary panes use the height proxy. The sun
    // shadow map distinguishes exposed facets from recessed ones.
    vec3 luma=vec3(.213,.715,.072);
    float exposed=smoothstep(.13,.66,dot(direct,luma)/max(.009,dot(tint,luma)))*(1.-live)*(1.-lamps);
    covered*=1.-exposed;
    panel*=mix(vec3(1.),vec3(.292,.40,.453),covered*(1.-lamps)*(1.-.94*live));
    // Indirect light beneath deep reveals falls off faster than the sky
    // approximation. Preserve bright reflected windows and the sun itself.
    float shade=(1.-smoothstep(.022,.088,dot(panel,luma)));
    float recess=shade*(1.-smoothstep(30.,64.,dist))*(1.-lamps);
    float absorption=basic ? .52 : mix(.43,.275,smoothstep(.64,.86,film.g));
    panel*=1.-absorption*recess*(.6+.4*covered)*(1.-exposed);
    if(lamps>0. && !basic){
      float falloff=.56+.67*smoothstep(.19,.94,y);
      panel+=occupancy(rooms)*(.094+.91*pane(rooms,vec2(.454,.348)))
        *mix(1.,falloff,visible)*(1.-veil*visible*.39)*(1.-.48*reveal)*innerFilm;
    }
    // The low daylight sky and adjacent masonry both illuminate exposed lites.
    panel+=vec3(.027,.033,.042)*exposed*(.68+.48*tone);
    return panel;
  }
  vec3 wallTint(vec3 light,vec3 albedo,vec2 xy,vec3 wn,float dist){
    // Some raised beds in the source are part of the same object as
    // their retaining walls. Use the horizontal lawn finish on their tops.
    if(abs(wn.y)>.78 && albedo.g>1.09*albedo.r && albedo.g>1.8*albedo.b){
      vec3 blades=materialAt(vSite.xz/3.65,vec2(0.));
      float fleck=grain(vSite.xz*1.57)-.5;
      float relief=dot(blades.yz,sunDir.xz);
      return light*vec3(.855,.99,1.37)*(1.04+1.52*blades.x-.75*relief+.42*fleck);
    }
    vec3 map=materialAt(xy/4.4,vec2(1.));
    // Keep plaster finer than the cast concrete used for piers and soffits.
    float plaster=smoothstep(.37,.73,dot(albedo,vec3(.213,.715,.072)));
    float cement=surfaceGrain(xy/4.4,vec2(1.,0.),map.x);
    float renderCoat=surfaceGrain(xy/3.08,vec2(0.),map.x);
    map.x=mix(map.x,mix(cement,renderCoat,plaster),.86);
    float side=1.-smoothstep(.26,.72,abs(wn.y));
    float nearby=1.-smoothstep(40.,138.,dist);
    float foot=0.;
    if(reliefBlend>0. && nearby>0.){
      vec2 uv=siteUV(vSite.xz)-vec2(1.25/2000.,1.25/2200.);
      float height=textureLod(wallBase,uv,0.).r*63.75+14.;
      foot=(1.-smoothstep(-.1,1.21,vSite.y-height))*reliefBlend*edgeFade(uv);
    }
    float streak=grain(xy*vec2(9.6,.57));
    float drip=nearby*smoothstep(.56,.96,streak)*(.057+.21*map.x);
    float grainLight=dot(map.yz,vec2(dot(vec2(wn.z,-wn.x),sunDir.xz),sunDir.y));
    float textureLight=(.66-.18*plaster)*map.x-.4*grainLight;
    return light*(.969+mix(.36,1.,side)*textureLight-side*(.23*foot+drip));
  }
  // The stone indices, physical joint width and vertical phase come from
  // the Blender panel graph. Integrate both edges across the pixel footprint.
  vec3 dressedStone(vec3 light,vec2 course,vec2 xy,vec3 wn){
    if(abs(wn.y)>=.42)return light;
    vec2 fw=clamp(fwidth(course),vec2(.0004),vec2(1.));
    vec2 a=fract(course)-.005-.5*fw;
    vec2 b=vec2(.99);
    vec2 keep=clamp((intervalIntegral(a+fw,b)-intervalIntegral(a,b))/fw,0.,1.);
    vec2 d=fract(course+.5)-.5;
    float visible=1.-smoothstep(.18,.91,max(fw.x,fw.y));
    vec2 edge=sign(d)*(1.-smoothstep(vec2(.0015),vec2(.0085)+fw,abs(d)));
    vec2 tangent=vec2(wn.z,-wn.x);
    float bevel=dot(edge*min(.009/fw,vec2(1.)),vec2(dot(tangent,sunDir.xz),sunDir.y));
    float variation=.083*(seed(floor(course))-.5)*visible;
    float deposits=grain(xy*vec2(3.26,.273))-.5;
    float streaks=grain(xy*vec2(.53,.0456))-.5;
    return light*(.993+variation+.235*deposits+.18*streaks
          -.57*(1.-keep.x*keep.y)+.22*bevel*visible*(1.-lamps));
  }
  vec3 stoneNoise(vec3 light,vec2 scale,vec2 xy,vec3 wn){
    vec2 q=mix(xy,vSite.xz,step(.72,abs(wn.y)))*scale.x;
    float mottling=.66*(grain(q)-.5)+.33*(grain(q*2.07)-.5)
                      +.25*(grain(q*4.21)-.5);
    return light*(.965+.73*scale.y*mottling);
  }
  // Estimate the solid angle of a canopy or arcade independently of trees.
  // Only reduce diffuse fill. A lit column at the opening keeps its sun.
  float obstruction(vec2 point,float rise){
    vec2 u=siteUV(point);
    vec2 roof=textureLod(campusField,u,0.).rg;
    return smoothstep(.64,.95,roof.g)*smoothstep(.5*rise,1.25*rise,roof.r*255.-vSite.y);
  }
  float arcade(vec3 n){
    vec2 p=vSite.xz+n.xz*2.;
    // A nearly horizontal slab has no stable projected normal. Derivative
    // noise used to swing the obstruction samples across the entire arcade.
    vec2 d=dot(n.xz,n.xz)<.01 ? vec2(.70710678) : normalize(n.xz);
    vec2 side=vec2(d.y,-d.x);
    float front=obstruction(p,2.);
    float towards=obstruction(p+4.8*d,4.);
    float close=obstruction(p+3.7*side,3.)+obstruction(p-3.7*side,3.);
    float block=.32*front+.21*towards+.175*close;
    if(n.y<-.45)block+=.19;
    if(n.y>.75)block+=.08*obstruction(p-4.8*d,4.);
    return smoothstep(.03,.97,block);
  }
  vec3 pavers(vec3 light,vec2 uv,vec2 xy,float size){
    // size 0: interlocking pavers, 1: slab, 2: vertical stone panels.
    vec2 px=fwidth(uv);
    float footprint=max(px.x,px.y);
    float visible=1.-smoothstep(.28,1.,footprint);
    vec2 brick=uv;
    if(size<.5){
      if(abs(uv.x)>7000.){
        // West bank: 2 red courses per 7. Lakeside: 3 per 10.
        float fraction=uv.x>0. ? 1./7. : .15;
        float offset=uv.x>0. ? (uv.y+2.5)/7. : (uv.y+3.5)/10.;
        float period=pane(vec2(.5,offset),vec2(.5,fraction));
        light*=mix(vec3(1.),vec3(1.36,.62,.55),period);
      }
      brick.x+=.5*mod(floor(uv.y),2.);
    }
    vec2 joint=size<.5 ? vec2(.013,.025) : size<1.5 ? vec2(.0036,.0072) : vec2(.002,.0038);
    vec2 width=clamp(px*1.12,vec2(.001),vec2(2.));
    // Keep the footprint integration close to zero. Subtracting two
    // integrals at the course IDs (+/- 10,000) destroys narrow grout lines.
    vec2 start=fract(brick)-joint-.5*width;
    vec2 w=1.-2.*joint;
    vec2 kept=clamp((intervalIntegral(start+width,w)-intervalIntegral(start,w))/width,0.,1.);
    float groove=1.-kept.x*kept.y;
    float batch=seed(floor(brick))-.5;
    vec3 aggregate=materialAt(xy/3.42,vec2(1.));
    if(size<1.5)aggregate.x=surfaceGrain(xy/3.25,vec2(0.,1.),aggregate.x);
    // Bevel shading follows the authored bond, even on rotated paths.
    // The opposing lips cancel as soon as the joint becomes subpixel.
    vec2 ax=dFdx(uv),ay=dFdy(uv);
    vec3 sx=dFdx(vSite),sy=dFdy(vSite);
    vec3 tu=sx*ay.y-sy*ax.y,tv=sy*ax.x-sx*ay.x;
    vec2 direct=vec2(dot(tu,sunDir),dot(tv,sunDir))/
      max(vec2(length(tu),length(tv)),vec2(.000001))*sign(ax.x*ay.y-ax.y*ay.x);
    vec2 fromEdge=fract(brick+.5)-.5;
    vec2 bevel=1.-smoothstep(joint,joint*2.65+width,abs(fromEdge));
    bevel*=clamp(fromEdge/(joint+.5*width),-1.,1.)*joint/(joint+width);
    float lip=-dot(bevel,direct)*.42*visible*(1.-lamps);
    float edge=(size<.5 ? .62 : .69);
    float variance=(size<.5 ? .38 : .212)*batch*visible;
    float grit=aggregate.x*.78-dot(aggregate.yz,size<1.5 ? sunDir.xz : direct)*.33+lip;
    // Pale fines and accumulated dust soften the warmer brick pigment.
    float red=size<.5 ? smoothstep(.09,.47,(light.r-light.g)/max(.01,light.r)) : 0.;
    float clay=size>1.5 ? smoothstep(.25,.69,(light.r-light.b)/max(.01,light.r)) : 0.;
    vec3 finish=light*(.965+variance+grit-edge*groove*visible)*mix(vec3(1.),vec3(.92,1.06,1.23),red);
    return mix(finish,finish*vec3(1.06,.94,1.12)+vec3(.052,.036,.039)*(1.-lamps),clay);
  }
  vec3 trimReflect(vec3 light, vec3 tint, vec3 eye, vec3 wn, float dist){
    vec3 ray=reflect(eye,wn);
    float fresnel=pow(1.-clamp(abs(dot(wn,eye)),0.,1.),3.);
    vec3 refl=bounceAt(ray,18.,skyFiltered(ray,3.4)*mix(.17,.61,smoothstep(-.23,.22,ray.y)));
    float glint=pow(max(0.,dot(sunDir,ray)),57.)*(1.-smoothstep(80.,290.,dist));
    // Pale brushed aluminium returns light from the reveals beside it.
    float pale=smoothstep(.34,.64,min(tint.r,min(tint.g,tint.b)));
    float nearby=(1.-smoothstep(40.,100.,dist))*(1.-lamps);
    light+=pale*nearby*(1.-smoothstep(.2,.75,abs(wn.y)))*(.11*vec3(1.,.91,.76)+light*.26);
    return mix(light*.93,refl*(.26+.74*tint),.083+.27*fresnel)
        + (1.-lamps)*glint*vec3(.29,.23,.17);
  }
`;

// When entering a low pass, blend resolved PCF shadows into the roof and
// canopy field before reaching the end of the cached shadow window. Distance
// is measured from the observer, so a window rebase never moves this band.
const shadowTransition = /* glsl */ `
  #include <shadowmap_pars_fragment>
  #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0
    uniform float shadowRange;
    // A 0.0125-radian sun is used by the master. Estimate blocker distance
    // on the actual depth map. Use the existing PCF at contacts and on phones.
    // Offsets remain fixed to the light axes while the observer strafes.
    float penumbra(sampler2D depths,vec2 dims,vec4 coord,float pcf,vec3 surfaceNormal){
      vec3 uv=coord.xyz/coord.w;
      vec3 right=normalize(vec3(sunDir.z,0.,-sunDir.x));
      vec3 up=cross(sunDir,right);
      float cosine=dot(surfaceNormal,sunDir);
      vec2 slope=vec2(dot(surfaceNormal,right),dot(surfaceNormal,up))*
        sign(cosine)/max(.14,abs(cosine));
      float nearest=unpackRGBAToDepth(texture2D(depths,uv.xy));
      float gap=clamp((uv.z-nearest)*2100.,0.,64.);
      // Search both sides so that the lit half of a shadow edge also softens.
      for(int i=0;i<4;i++){
        vec2 delta=vec2(i<2 ? 1.:-1.,(i==0||i==2) ? 1.:-1.)*2.5/dims;
        float z=unpackRGBAToDepth(texture2D(depths,uv.xy+delta));
        gap=max(gap,min(64.,(uv.z-z)*2100.+dot(delta,slope)*248.));
      }
      if(gap<9.)return pcf;
      float r=.00625*gap/248.;
      vec2 disk=vec2(1.,0.);
      float lit=0.;
      for(int i=0;i<12;i++){
        vec2 delta=disk*(r*sqrt((float(i)+.5)/12.));
        float compare=uv.z+(dot(delta,slope)*248.-.09*max(1.,length(slope)))/2100.;
        lit+=texture2DCompare(depths,uv.xy+delta,compare);
        disk=mat2(-.73737,.67549,-.67549,-.73737)*disk;
      }
      return mix(pcf,lit/12.,.83*smoothstep(9.,25.,gap));
    }
    float sunVisibility(sampler2D depthMap, vec2 dims, float intensity, float bias, float radius, vec4 coord, vec3 n){
      if(shadowRange<=0.)return getShadow(depthMap,dims,intensity,bias,radius,coord);
      // The orthographic map covers distance perpendicular to the sun.
      // Recesses behind fins can be far from the eye yet near its centre
      // in light space. Keep the handoff stable when the shadow cache moves.
      vec3 offset=vSite-cameraPosition;
      float radius2=dot(offset,offset);
      float depth=dot(offset,sunDir);
      float across2=max(0.,radius2-depth*depth);
      float t=smoothstep(.52,1.,across2/(shadowRange*shadowRange));
      float lamp=1.;
      if(t<1.){
        // Slope-scaled depth bias covers the PCF filter's footprint on
        // grazing surfaces without making small shadows float at noon.
        float incidence=abs(dot(inverseTransformDirection(n,viewMatrix),sunDir));
        float slope=sqrt(max(0.,1.-incidence*incidence))/max(incidence,.16);
        lamp=getShadow(depthMap,dims,intensity,bias*clamp(1.52*slope,1.,7.),radius,coord);
        if(compactMode<.5 && captureView<.5 && incidence>.11 && radius2<3600.)
          lamp=penumbra(depthMap,dims,coord,lamp,inverseTransformDirection(n,viewMatrix));
      }
      if(t>0.){
        vec3 samplePoint=vSite+sunDir*12.;
        vec2 uv=siteUV(samplePoint.xz);
        float top=textureLod(campusField,uv,1.).r*255.;
        float shade=smoothstep(1.6,9.,top-samplePoint.y)*edgeFade(uv);
        // Include taller, more distant casters beyond the local shadow map.
        vec3 p=vSite+sunDir*36.;
        vec2 s=siteUV(p.xz);
        float ridge=smoothstep(2.,10.,textureLod(campusField,s,1.).r*255.-p.y)*edgeFade(s);
        lamp=mix(lamp,1.-.71*max(shade,ridge),t);
      }
      return lamp;
    }
    #define getShadow(a,b,c,d,e,f) sunVisibility(a,b,c,d,e,f,normal)
  #endif
`;

const surface = {
  plain: '',
  rubber: /* glsl */ `
    outgoingLight*=vec3(.55,.79,1.12)*(.95+.10*grain(vSite.xz*1.7));
    outgoingLight+=(1.-lamps)*vec3(.031,.017,.021);
  `,
  ground: /* glsl */ `
    float broad=grain(vSite.xz*.062);
    float patches=grain(vSite.xz*.35);
    vec3 blades=materialAt(vSite.xz/3.65,vec2(0.));
    float relief=dot(blades.yz,sunDir.xz);
    outgoingLight*=mix(vec3(.61,.68,.60),vec3(1.17,1.14,1.025),.44*broad+.56*patches)
        +blades.x*1.06-.61*relief;
  `,
  pavement: /* glsl */ `
    vec3 grains=materialAt(vSite.xz/5.6,vec2(1.,0.));
    float wear=grain(vSite.xz*.31);
    float slope=dot(grains.yz,sunDir.xz);
    outgoingLight*=.849+.248*wear+grains.x*.96-.63*slope;
    float grazing=pow(1.-min(1.,abs(eye.y)),4.);
    outgoingLight+=vec3(.021,.022,.023)*grazing*(1.-lamps)*(.78+.36*wear+.5*grains.x);
  `,
  tile: /* glsl */ `
    vec3 joints=materialAt(vSite.xz/3.36,vec2(0.,1.));
    joints.x=surfaceGrain(vSite.xz/3.25,vec2(0.,1.),joints.x);
    float moisture=.865+.19*grain(vSite.xz*.32);
    outgoingLight*=moisture+joints.x*1.18-.49*dot(joints.yz,sunDir.xz);
    outgoingLight*=vec3(.998,1.037,1.105);
    // The concrete source mixes pale aggregate into the pavement finish.
    float skirt=pow(1.-min(1.,abs(eye.y)),3.);
    outgoingLight+=vec3(.032,.039,.051)*skirt*(1.-lamps);
  `,
  roof: /* glsl */ `
    float variation=grain(vSite.xz*.11);
    float seam=textureDetail(vSite.xz/4.4,vec2(1.));
    outgoingLight*=vec3(.978,1.055,1.135)*(.965+.19*variation+.52*seam);
  `,
  metal: /* glsl */ `
    outgoingLight=trimReflect(outgoingLight,diffuseColor.rgb,eye,wn,dist);
  `,
  paver: /* glsl */ `
    outgoingLight=pavers(outgoingLight,vPattern,vSite.xz,0.);
  `,
  slab: /* glsl */ `
    outgoingLight=pavers(outgoingLight,vPattern,vSite.xz,1.);
  `,
  ashlar: /* glsl */ `
    vec2 xy=vec2(axis,vSite.y);
    outgoingLight=dressedStone(wallTint(outgoingLight,diffuseColor.rgb,xy,wn,dist),vPattern,xy,wn);
  `,
  litTrim: /* glsl */ `
    outgoingLight+=diffuseColor.rgb*vPattern.x;
  `,
  speckle: /* glsl */ `
    outgoingLight=stoneNoise(outgoingLight,vPattern,vec2(axis,vSite.y),wn);
  `,
  pitch: /* glsl */ `
    // Grass cut in opposing directions has a much subtler relief than meadow.
    outgoingLight*=vec3(1.19,1.16,1.72)*(.94+.12*grain(vSite.xz*.86));
    outgoingLight=mix(outgoingLight,vec3(.101,.199,.061)*(1.-lamps),.16);
  `,
  pitchPaint: /* glsl */ `
    outgoingLight*=1.+1.38*smoothstep(35.,115.,dist);
  `,
  tilewall: /* glsl */ `
    vec2 xy=vec2(axis,vSite.y);
    outgoingLight=pavers(wallTint(outgoingLight,diffuseColor.rgb,xy,wn,dist),vPattern,xy,2.);
  `,
  detail: /* glsl */ `
    // All triangles of a given fitting share the same per-vertex finish ID.
    // Compact materials can therefore occupy one draw without losing glass,
    // brick bonds or metallic edges. Uniform branches skip unrelated samples.
    vec2 xy=vec2(axis,vSite.y);
    #ifdef USE_LOGARITHMIC_DEPTH_BUFFER
      // Match the resident layers' depth order. Road paint and horizontal
      // inlays share the neutral wall finish, but sit above the paving.
      float offset=vFinish<.5 ? (abs(wn.y)>.74 ? 6. : 1.) :
                   vFinish<1.5 ? -1. : vFinish<2.5 ? 3. :
                   vFinish<4.5 ? 1. : vFinish<5.5 ? -1. : 0.;
      gl_FragDepth-=offset*.00000018;
    #endif
    if(vFinish<.5){
      outgoingLight=wallTint(outgoingLight,diffuseColor.rgb,xy,wn,dist);
    }else if(vFinish<1.5){
      outgoingLight=glazing(outgoingLight,reflectedLight.directDiffuse,diffuseColor.rgb,vCoating,eye,wn,vec2(0.),dist);
    }else if(vFinish<2.5){
      outgoingLight=trimReflect(outgoingLight,diffuseColor.rgb,eye,wn,dist);
    }else if(vFinish<4.5){
      outgoingLight=pavers(outgoingLight,vPattern,vSite.xz,vFinish-3.);
    }else if(vFinish<5.5){
      outgoingLight=pavers(wallTint(outgoingLight,diffuseColor.rgb,xy,wn,dist),vPattern,xy,2.);
    }else if(vFinish<6.5){
      float fibre=grain(xy*vec2(1.6,53.))-.5;
      outgoingLight*=.978+.86*surfaceGrain(xy/2.46,vec2(1.),.39*fibre);
    }else if(vFinish<7.5){
      // Sunlight through thin planted leaves, including their reverse faces.
      float translucent=pow(max(dot(eye,sunDir),0.),4.)*(1.-lamps);
      outgoingLight*=.79+.22*grain(vSite.xz*12.);
      // Petals in the model have light coming through their reverse side.
      float flower=smoothstep(.18,.54,diffuseColor.r-diffuseColor.b);
      outgoingLight+=flower*diffuseColor.rgb*vec3(.46,.32,.23)*(1.-lamps);
      outgoingLight+=diffuseColor.rgb*(.018+.19*translucent);
      float foliage=smoothstep(.012,.096,diffuseColor.g-max(diffuseColor.r,diffuseColor.b));
      outgoingLight*=1.-.18*foliage;
    }else if(vFinish<8.5){
      outgoingLight+=diffuseColor.rgb*vPattern.x;
    }else if(vFinish<9.5){
      outgoingLight=dressedStone(wallTint(outgoingLight,diffuseColor.rgb,xy,wn,dist),vPattern,xy,wn);
    }else{
      outgoingLight=stoneNoise(outgoingLight,vPattern,xy,wn);
    }
  `,
  vehicle: /* glsl */ `
    // Paint, glass and headlights stay in a common batch with the axles.
    if(vFinish>8.5){
      outgoingLight+=diffuseColor.rgb*lamps*1.35;
    }else if(vFinish>1.5){
      vec3 ray=reflect(eye,wn);
      float grazing=pow(1.-clamp(abs(dot(eye,wn)),0.,1.),4.);
      vec3 reflected=bounceAt(ray,32.,skyFiltered(ray,1.4)*mix(.095,.85,smoothstep(-.12,.21,ray.y)));
      reflected=bounceAt(ray,9.,reflected);
      if(vFinish>7.5){
        outgoingLight=mix(outgoingLight*.55,reflected*vec3(.71,.81,.89),.135+.52*grazing);
      } else {
        outgoingLight=mix(outgoingLight,reflected,.048+.24*grazing);
        outgoingLight+=pow(max(0.,dot(ray,sunDir)),130.)*vec3(.82,.77,.69)*(1.-lamps);
      }
    }
  `,
  water: waterSurface,
  glass: /* glsl */ `
    outgoingLight=glazing(outgoingLight,reflectedLight.directDiffuse,diffuseColor.rgb,vCoating,eye,wn,vPanel,dist);
    #if defined(FOLDED_GLAZING) && NUM_DIR_LIGHTS > 0
      // A secondary reflection within the actual sawtooth section. Intersect
      // the reflected ray with the finite neighbouring panel, so that the
      // orange return changes width and disappears as the drone passes it.
      if(!gl_FrontFacing && vFold.z>0. && lamps<1.){
        vec3 u=vec3(-wn.z,0.,wn.x);
        vec3 ray=reflect(eye,wn);
        float along=dot(ray,u);
        float normalRay=max(.001,dot(ray,wn));
        float denom=vFold.y*normalRay-vFold.z*along;
        float t=vFold.x/max(.0001,denom);
        float y=vSite.y+t*vFold.z*ray.y;
        float hit=smoothstep(.0,.04,t)*(1.-smoothstep(.92,1.,t))*
          (1.-smoothstep(vFold.w-.12,vFold.w,y));
        vec3 normalTile=normalize(u*vFold.z-wn*vFold.y);
        float sun=max(.0,dot(normalTile,sunDir));
        vec3 ceramic=vec3(.61,.107,.046)*(.18+directionalLights[0].color*.319*sun);
        ceramic*=.92+.12*grain(vec2(t*1.8,y)*3.);
        outgoingLight=mix(outgoingLight,ceramic,hit*.81);
      }
    #endif
    if(vCoating.a<.08)diffuseColor.a=.176+.63*pow(1.-min(abs(dot(wn,eye)),1.),4.);
  `,
  city: /* glsl */ `
    // The source tower atlas encodes each building's own glazing and rooms.
    vec3 finish=texture2D(cladding,vTowerUV).rgb;
    float windowMask=1.-smoothstep(.08,.18,dot(finish,vec3(.213,.715,.072)));
    vec3 env=min(skyAt(reflect(eye,wn)),vec3(1.55));
    float grazing=pow(1.-clamp(abs(dot(eye,wn)),0.,1.),3.);
    outgoingLight=outgoingLight*finish + env*(.04+.2*grazing)*windowMask;
    outgoingLight+=texture2D(windowLights,vTowerUV).rgb*(.05+12.5*lamps);
  `,
  granite: /* glsl */ `
    // The engraved block uses a much finer aggregate than the wall panels.
    vec2 sampleXY=vec2(axis,vSite.y);
    float flecks=grain(sampleXY*93.)-.5;
    outgoingLight*=vec3(1.53,1.65,1.85)*(.98+.43*flecks);
  `,
  stone: /* glsl */ `
    outgoingLight=wallTint(outgoingLight,diffuseColor.rgb,abs(wn.y)>.995 ? vSite.xz : vec2(axis,vSite.y),wn,dist);
  `,
  clay: /* glsl */ `
    // Folded ceramic panels already have their true seams in the model.
    // Glaze scatters light even on faces turned away from direct sun.
    vec2 xy=vec2(axis,vSite.y);
    float patina=textureDetail(xy/3.89,vec2(1.));
    float irregular=grain(xy*vec2(.525,7.71))-.5;
    float oblique=pow(1.-clamp(abs(dot(wn,eye)),0.,1.),3.);
    outgoingLight+=diffuseColor.rgb*vec3(.071,.104,.128)*(1.-lamps);
    outgoingLight*=.974+patina*.255+irregular*.09;
    float sunlit=smoothstep(.01,.38,dot(wn,sunDir));
    float cavity=arcade(wn)*(1.-sunlit);
    outgoingLight*=1.-.72*cavity;
    outgoingLight+=vec3(.052,.037,.033)*(1.-lamps)*sunlit;
    outgoingLight+=vec3(.020,.014,.011)*oblique*(1.-lamps);
  `,
  timber: /* glsl */ `
    vec2 grainXY=abs(wn.y)>.65 ? vSite.xz : vec2(axis,vSite.y);
    float fibre=grain(grainXY*vec2(1.47,48.));
    float grainLight=grain(grainXY*vec2(.47,5.));
    float wood=surfaceGrain(grainXY/2.46,vec2(1.),(fibre-.5)*.31);
    outgoingLight*=1.+.86*wood+.123*(grainLight-.5);
  `,
  foliage: /* glsl */ `
    // Canopy cards already contain bounced and direct light from the bake.
    outgoingLight*=vec3(.58,.50,.65);
    // Back-lit leaves transmit light even on the shaded side of a crown.
    float transmission=pow(max(0.,dot(eye,sunDir)),3.);
    outgoingLight+=diffuseColor.rgb*(1.-lamps)*(.045+.15*transmission);
    // Warm reflected lamp light on foliage bordering paths.
    if(lightMode>.5){
      vec2 uvSite=siteUV(vSite.xz);
      vec4 spill=texture2D(lampField,uvSite);
      outgoingLight+=diffuseColor.rgb*(spill.rgb*.78+vec3(2.,1.1,.48)*spill.a)*lamps*edgeFade(uvSite);
    }
  `,
};

// These groups select the shading calculation, never the base colour.
export const shading = new Map();
for (const [kind, layers] of Object.entries({
  ground:
    'grass forest_floor lawn meadow city_terrain turf stripe hedge salvia marigold city_garden',
  water: 'river lagoon pool city_river',
  pavement: 'asphalt trail city_road city_avenue city_path city_concrete',
  tile: 'path sidewalk courtyard streetBrick bridge pearl flint',
  metal: 'fixture metal screen jade joint city_rail city_metal city_glass flagGold brass',
  stone: 'furniture wall sandstone curb riprap city_ivory city_sand city_slate city_bank',
  clay: 'terracotta city_clay',
  timber: 'wood',
  glass: 'glass balustrade',
  granite: 'granite',
  roof: 'roof city_roof',
  city: 'city_wall',
  rubber: 'track',
  slab: 'slab',
  paver: 'paver',
  tilewall: 'tilewall',
  ashlar: 'ashlar',
  speckle: 'speckle',
  litTrim: 'litTrim',
  pitch: 'pitch',
  pitchPaint: 'pitchPaint',
  detail: 'detail',
})) {
  for (const layer of layers.split(' ')) shading.set(layer, kind);
}

// Use a single material pass. Varyings are in metres to keep materials fixed
// to the site while flying, with derivatives to filter sub-pixel features.
export function surfaceDetail(mat, kind, uniforms) {
  if (surface[kind] === undefined) kind = 'plain';
  const architectural = [
    'glass',
    'city',
    'stone',
    'granite',
    'clay',
    'timber',
    'metal',
    'tilewall',
    'ashlar',
    'speckle',
    'detail',
    'vehicle',
  ].includes(kind);
  const ground = ['ground', 'pavement', 'tile', 'water', 'paver', 'slab'].includes(kind);
  const grass = ['grass', 'meadow', 'lawn'].includes(mat.name);
  const fringe = mat.name === 'city_terrain' || mat.name === 'city_garden';
  const turf = mat.name === 'turf' || mat.name === 'stripe';
  if (mat.name === 'balustrade') {
    // The glass rail is a separate, two-sided mesh in front of the rooms.
    mat.transparent = true;
    mat.depthWrite = false;
    mat.forceSinglePass = true;
  }
  mat.customProgramCacheKey = () => (grass ? 'grass' : turf ? 'turf' : fringe ? 'fringe' : kind);
  mat.onBeforeCompile = (shader) => {
    if (kind === 'foliage') softenTrees(shader);
    shader.vertexShader =
      'varying vec3 vSite;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
          #ifdef USE_INSTANCING
            vSite=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;
          #else
            vSite=(modelMatrix*vec4(transformed,1.)).xyz;
          #endif
        `,
      );
    if (['paver', 'slab', 'tilewall', 'detail', 'speckle', 'litTrim', 'ashlar'].includes(kind)) {
      shader.vertexShader =
        'varying vec2 vPattern;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvPattern=uv;',
        );
      shader.fragmentShader = 'varying vec2 vPattern;\n' + shader.fragmentShader;
    }
    if (kind === 'vehicle') {
      shader.vertexShader =
        'attribute float finishId; varying float vFinish;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n vFinish=finishId;',
        );
      shader.fragmentShader = 'varying float vFinish;\n' + shader.fragmentShader;
    }
    if (kind === 'detail') {
      shader.vertexShader =
        'attribute float appear,finishId; uniform float uClock; varying vec4 vCoating; varying float vReveal,vFinish;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
           vFinish=finishId;
           vec2 packedFilm=uv*128.;
           vCoating=vec4(floor(packedFilm.x/256.),mod(packedFilm.x,256.),
                         floor(packedFilm.y/256.),mod(packedFilm.y,256.))/255.;
           vReveal=appear<0. ? 1.-smoothstep(0.,.18,uClock+appear) : appear>0. ? smoothstep(0.,.26,uClock-appear) : 1.;`,
        );
      // Fixed interleaved gradient noise has a stable coverage fraction
      // without per-frame temporal sparkle or translucent sorting.
      shader.fragmentShader =
        'varying float vReveal,vFinish; varying vec4 vCoating;\n' +
        shader.fragmentShader.replace(
          '#include <clipping_planes_fragment>',
          `#include <clipping_planes_fragment>
           float threshold=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
           if(vReveal<=threshold)discard;`,
        );
    }
    if (kind === 'glass') {
      shader.vertexShader =
        'attribute vec4 _coating; varying vec4 vCoating; varying vec2 vPanel;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvCoating=_coating; vPanel=uv;',
        );
      shader.fragmentShader =
        'varying vec4 vCoating; varying vec2 vPanel;\n' + shader.fragmentShader;
    }
    if (mat.defines?.FOLDED_GLAZING) {
      shader.vertexShader =
        'attribute vec4 _fold; varying vec4 vFold;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\n vFold=_fold;',
        );
      shader.fragmentShader = 'varying vec4 vFold;\n' + shader.fragmentShader;
    }
    if (kind === 'city') {
      shader.vertexShader =
        'varying vec2 vTowerUV;\n' +
        shader.vertexShader.replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvTowerUV=uv;',
        );
      shader.fragmentShader =
        'varying vec2 vTowerUV; uniform sampler2D cladding, windowLights;\n' +
        shader.fragmentShader;
    }
    Object.assign(shader.uniforms, uniforms);
    // Nearly coplanar markings get a small, deterministic order in
    // logarithmic depth, including at the far end of the campus.
    const layers = {
      line: 10,
      pitchPaint: 14,
      pitch: 5,
      litTrim: 6,
      stripe: 5,
      track: 3,
      turf: 2,
      glass: 1,
      metal: 4,
      screen: 3,
      ink: 7,
      engraving: 5,
      roof: 2,
      wood: 2,
      terracotta: 2,
      granite: 2,
      stone: 2,
      pool: 2,
      bluecourt: 3,
      redcourt: 2,
      sidewalk: 3,
      slab: 3,
      paver: 3,
      tilewall: 1,
      detail: 2,
      curb: 5,
      path: 2,
      streetBrick: 3,
      pearl: 4,
      flint: 3,
      asphalt: 1,
      bridge: 4,
      city_road: 2,
      city_path: 3,
    };
    shader.uniforms.layerBias = { value: (layers[mat.name] ?? 0) * 0.00000018 };
    const code = `
      vec3 delta=vSite-cameraPosition;
      float dist=length(delta);
      vec3 eye=delta/max(.001,dist);
      ${
        architectural
          ? `
        vec3 wn=inverseTransformDirection(normal,viewMatrix);
        float axis=abs(wn.y)<.995 && abs(wn.x)>abs(wn.z) ? vSite.z : vSite.x;
      `
          : ''
      }
      vec2 aoUV=siteUV(vSite.xz)-vec2(.625/2000.,.625/2200.);
      float ao=texture2D(occlusion,aoUV).r;
      float coverage=edgeFade(aoUV);
      outgoingLight*=1.-coverage*(1.-ao)*${kind === 'foliage' ? '0.18' : ground ? '0.61' : kind === 'roof' ? '0.43' : '0.35'};
      ${
        [
          'stone',
          'tilewall',
          'detail',
          'ashlar',
          'speckle',
          'paver',
          'slab',
          'tile',
          'metal',
        ].includes(kind)
          ? `
        if(dist<144. && compactMode<.5){
          float shade=arcade(${architectural ? 'wn' : 'vec3(0.,1.,0.)'});
          float strength=(1.-smoothstep(65.,144.,dist))*coverage;
          vec3 bounce=min(outgoingLight,reflectedLight.indirectDiffuse);
          // Warm reflected light from the pavement remains under a roof.
          float enclosed=smoothstep(.18,.82,shade);
          outgoingLight-=bounce*(.035+vec3(.65,.686,.733)*enclosed)*strength;
          ${
            kind === 'speckle'
              ? `
          // Sky sheen on polished granite, excluding vertical reveals
          // and stone inside covered corridors.
          float up=max(wn.y,0.);
          float grazing=1.-min(1.,abs(eye.y));
          outgoingLight+=vec3(.059,.064,.07)*grazing*grazing*up*up
            *ao*(1.-enclosed)*(1.-lamps)*strength;
          `
              : ''
          }
        }
        `
          : ''
      }
      ${surface[kind]}
      ${kind === 'water' ? '#define WEIR_POOL\n' + spillway : kind === 'detail' ? spillway : ''}
      ${
        kind === 'plain' || kind === 'stone'
          ? `
        // The preview groups the enamel lettering with stone. Use the same
        // linear paint range for both, restoring reflected daylight on the
        // shaded faces with no change to direct sun or night exposure.
        vec3 paint = diffuseColor.rgb;
        float enamel = smoothstep(.68,.79,paint.r)
          * (1.-smoothstep(.16,.21,paint.g)) * smoothstep(.055,.095,paint.g)
          * (1.-smoothstep(.028,.055,paint.b));
        outgoingLight += reflectedLight.indirectDiffuse * vec3(.64,.75,.57)
          * enamel * (1.-lamps) * (1.-smoothstep(.025,.23,reflectedLight.directDiffuse.r));
      `
          : ''
      }
      ${
        fringe
          ? `
        // Terrain vertex colours mix vegetation with roads, buildings
        // and open water. Only correct the green end of that gradient.
        vec3 land=diffuseColor.rgb;
        float planted=smoothstep(.012,.036,land.g-max(land.r,land.b));
        outgoingLight*=mix(vec3(1.),vec3(.76,.82,1.11),planted*(1.-lamps));
      `
          : ''
      }
      ${turf ? 'outgoingLight*=vec3(.76,.91,1.48);' : ''}
      ${
        grass
          ? `
        outgoingLight*=vec3(1.23,1.11,1.26)*(1.-.20*coverage*(1.-ao));
        // Low-angle sheen on the tips of short grass remains visible once
        // the camera no longer resolves individual blades.
        float glancing=1.-min(1.,abs(eye.y));
        outgoingLight+=vec3(.032,.039,.046)*glancing*glancing*ao
          *(1.-lamps)*smoothstep(3.,12.,dist)*(.58+.84*patches);
      `
          : ''
      }
      ${
        ground
          ? `
        vec2 uvSite=siteUV(vSite.xz);
        vec3 field=texture2D(campusField,uvSite,1.15).rgb;
        float inside=edgeFade(uvSite);
        float occluded=smoothstep(1.65,11.,field.r*255.-vSite.y);
        outgoingLight*=1.-inside*occluded*.10;
        if(lightMode>.5){
          vec3 pool=texture2D(lampField,uvSite).rgb;
          float patches=.83+.29*grain(vSite.xz*2.71);
          outgoingLight+=diffuseColor.rgb*pool*vec3(1.,.88,.77)*inside*lamps*patches*${kind === 'pavement' ? '3.2' : ['tile', 'slab', 'paver'].includes(kind) ? '0.95' : '0.56'};
        }
      `
          : ''
      }
      ${
        architectural && kind !== 'city' && kind !== 'glass'
          ? `
        if(lamps>0.){
          vec2 uvSite=siteUV(vSite.xz);
          vec3 bounced=texture2D(lampField,uvSite,3.).rgb;
          float floorY=textureLod(wallBase,uvSite,0.).r*63.75+14.;
          float low=mix(.85,1.-smoothstep(2.,16.,vSite.y-floorY),reliefBlend*step(15.,floorY));
          outgoingLight+=diffuseColor.rgb*bounced*lamps*edgeFade(uvSite)*.6*low;
        }`
          : ''
      }
      // Keep sunlit plaster and metal neutral as their area grows in aerial views.
      ${
        [
          'ashlar',
          'tilewall',
          'stone',
          'metal',
          'speckle',
          'roof',
          'detail',
          'city',
          'tile',
        ].includes(kind)
          ? `float pale=smoothstep(.23,.54,min(min(diffuseColor.r,diffuseColor.g),diffuseColor.b));
          float openAir=smoothstep(18.,126.,dist);
          outgoingLight*=1.+vec3(.06,.134,.228)*pale*openAir*(1.-lamps);`
          : ''
      }
      ${
        ['slab', 'metal', 'tile', 'stone', 'timber', 'paver', 'detail', 'tilewall'].includes(kind)
          ? `
        // Diffuse spill from the four slots under the Lynn gallery, in site metres.
        vec3 hall=abs(vSite-vec3(-437.2,33.5,556.3));
        if(all(lessThan(hall,vec3(6.2,5.4,22.9)))){
          vec3 soft=1.-smoothstep(vec3(4.,3.95,17.7),vec3(6.2,5.4,22.9),hall);
          vec4 dz=(vSite.z-vec4(542.08,548.77,556.39,569.81))*vec4(.25,.35,.34,.18);
          vec4 dx=(vSite.x+vec4(438.45,438.36,433.66,438.17))*.28;
          float bounce=dot(1./(1.+dx*dx+dz*dz),vec4(.79,.82,.84,1.));
          outgoingLight+=diffuseColor.rgb*soft.x*soft.y*soft.z*
            (vec3(.26,.24,.22)*(1.-lamps)+vec3(.48,.39,.32)*bounce);
        }`
          : ''
      }
      outgoingLight=displayRGB(aerial(outgoingLight,eye,dist));
      ${
        kind === 'water'
          ? `
        // Warm sky grades must not turn the lake, river or pools green.
        float waterValue=dot(outgoingLight,vec3(.2126,.7152,.0722));
        float glint=smoothstep(.46,.96,waterValue);
        vec3 tint=mix(vec3(.69,1.,1.335),vec3(.92,1.,1.07),glint);
        outgoingLight=mix(tint*waterValue,outgoingLight,.57);
        outgoingLight.g=max(outgoingLight.g,outgoingLight.r*mix(1.12,1.02,glint));
        outgoingLight.b=max(outgoingLight.b,outgoingLight.g*mix(1.19,1.045,glint));
      `
          : ''
      }
      #include <opaque_fragment>
    `;
    shader.fragmentShader =
      atmosphere +
      siteFunctions +
      shader.fragmentShader
        .replace('#include <shadowmap_pars_fragment>', shadowTransition)
        .replace('#include <opaque_fragment>', code)
        .replace(
          '#include <logdepthbuf_fragment>',
          '#include <logdepthbuf_fragment>\n#ifdef USE_LOGARITHMIC_DEPTH_BUFFER\n gl_FragDepth-=layerBias;\n#endif',
        )
        .replace('#include <colorspace_fragment>', '');
  };
}
