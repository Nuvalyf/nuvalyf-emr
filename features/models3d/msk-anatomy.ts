// Musculoskeletal model knowledge: tissue categories, body regions and the
// condition lists offered when a point is marked. Ported from the approved
// 3D chart prototype. Pure data and functions: shared by server and client.
//
// Mesh names in the model are "<tag>~<structure>~<side>", where tag is
// B (bone), M (muscle/soft tissue) or J (joint structure) and side is L, R or M.

export type RegionKey = "head_neck" | "spine" | "thorax_abdomen" | "shoulder" | "arm_elbow" | "forearm_hand" | "pelvis_hip" | "thigh" | "knee_leg" | "ankle_foot";
export type TissueKey = "bone" | "cartilage" | "ligament" | "disc" | "capsule" | "muscle" | "fascia";
export type SystemKey = "skeletal" | "muscular" | "both";

export const REGIONS: Record<RegionKey, string> = {head_neck:'Head, face & neck', spine:'Spine', thorax_abdomen:'Thorax & abdomen', shoulder:'Shoulder girdle',
  arm_elbow:'Arm & elbow', forearm_hand:'Forearm, wrist & hand', pelvis_hip:'Pelvis & hip', thigh:'Thigh & femur',
  knee_leg:'Knee & leg', ankle_foot:'Ankle & foot'};

export const REGION_KEYS = Object.keys(REGIONS) as RegionKey[];

export const TISSUES: Record<TissueKey, { label: string; color: string; cap: string; def: boolean }> = {
  bone:{label:'Bones', color:'#e6dac0', cap:'#d8c79e', def:true},
  cartilage:{label:'Cartilage', color:'#a8c4d0', cap:'#8fb0bf', def:true},
  ligament:{label:'Ligaments', color:'#d9c9a0', cap:'#cdbf9a', def:true},
  disc:{label:'Discs, menisci & labra', color:'#c4b27d', cap:'#b8a77a', def:true},
  capsule:{label:'Joint capsules', color:'#d6c7a8', cap:'#cdbf9a', def:false},
  muscle:{label:'Muscles & tendons', color:'#a33a36', cap:'#8e2323', def:true},
  fascia:{label:'Fascia, bursae & sheaths', color:'#d8cdb5', cap:'#d9cfb8', def:false}};

export const TISSUE_KEYS = Object.keys(TISSUES) as TissueKey[];

export const SYSTEM_TISSUES: Record<SystemKey, TissueKey[]> = {skeletal:['bone','cartilage','ligament','disc'], muscular:['muscle'],
  both:['bone','cartilage','ligament','disc','muscle']};


const RULES: [RegionKey, RegExp][] = [
 ['head_neck', /palpebr|(superior|inferior) tarsal|(superior|inferior) tarsus|tendinous ring|(superior|inferior|medial|lateral) rectus muscle|(superior|inferior) oblique muscle|orbicularis|corrugator|procerus|nasalis|nasolabialis|septi nasi|risorius|mentalis|buccinator|bucinator|levator (labii|anguli)|depressor (anguli|labii|septi|supercilii)|zygomaticus|frontalis|epicranial|temporoparietalis|auricularis|digastric|glossus|pharyng|laryng|arytenoid|cricothyroid|veli palatini|uvul/],
 ['ankle_foot', /calcan|talus|talo|tarsal|tarso|metatars|navicular|cuboid|cuneiform|sesamoid|of foot|hallucis brevis|abductor hallucis|adductor hallucis|plantar(?!is)|plantae|\btoe|malleol|ankle|digitorum brevis|tibiofibular ligament|tibiotalar|tibionavicular|tibiocalcaneal|fibular retinaculum/],
 ['knee_leg',   /digitorum longus|hallucis longus|tibialis|fibularis|peroneus|gastrocnemius|soleus|plantaris|poplite|crural|patell|menisc|cruciate|tibial collateral|fibular collateral|knee|anserine|\btibia\b|\bfibula\b|fibular head|of leg|tibiofibular/],
 ['shoulder',   /conoid|^trapezoid ligament$|glenohumeral|coracohumeral|acromi|clavic|scapul|glenoid|coraco|supraspinatus|infraspinatus|subscapularis|deltoid|subdeltoid|subacromial|rhomboid|serratus anterior|pectoral|latissimus|trapezius|subclavius|transverse humeral|intertubercular|(?<!pronator )teres/],
 ['arm_elbow',  /elbow|annular ligament|bicipitoradial|olecran|quadrate ligament|^(radial|ulnar) collateral ligament$|anconeus/],
 ['forearm_hand',/hand|carp|scaphoid|lunate|triquetr|pisiform|hamate|capitate|trapezium|trapezoid|pollicis|wrist|forearm|antebrach|radius|ulna|radial|radio|pronator|supinator|palmar|palmaris|brachioradialis|extensor digitorum|extensor indicis|extensor digiti|flexor digitorum|digiti minimi|phalan|finger|lumbrical|interossei|common flexor|oblique cord|cruciform|synovial sheaths/],
 ['arm_elbow',  /humer|brachi|triceps|of arm\b/],
 ['pelvis_hip', /hip bone|ilium|iliac|ischi|pubi|pubo|acetabul|sacro-?iliac|sacrospinous|sacrotuberous|iliolumbar|iliofemoral|head of femur|hip joint|gluteus|gluteal|piriformis|obturator|gemellus|quadratus femoris|psoas|iliopsoas|tensor fasciae|inguinal|coccygeus|iliococc|levator ani|iliopectineal|trochanteric|sciatic bursa|triradiate|\banal\b|zona orbicularis|interpubic/],
 ['spine',      /vertebra|atlas|^axis|sacrum|coccyx|intervertebral|longitudinal ligament|flava|interspinous|supraspinous|intertransverse|nuchal|multifidus|rotatores|semispinalis|spinalis|longissimus|iliocostalis|interspinales|splenius|quadratus lumborum|thoracolumbar|sacrococcygeal|intertransversarii/],
 ['thorax_abdomen',/\brib\b|\bribs\b|sternum|sternal|costal|costo|intercostal|xiphoid|manubrium|diaphragm|serratus posterior|levatores|transversus thoracis|abdominal|abdominis|linea alba|pyramidalis|transversalis|thorac/],
 ['head_neck',  /skull|cranium|frontal bone|parietal|temporal bone|occipital|sphenoid|mandible|maxilla|zygomatic|nasal bone|sternocleidomastoid|scalen|colli|capitis|temporalis|masseter|platysma|omohyoid|cervical|neck|hyoid|pterygoid|temporal/],
 ['thigh',      /femur|femoral|femoris|quadriceps|vastus|sartorius|gracilis|adductor (longus|brevis|magnus|minimus)|pectineus|semitendinosus|semimembranosus|fascia lata|iliotibial|thigh|hamstring/]];


export function categorize(tag: string, base: string): TissueKey {
  const n = base.toLowerCase();
  if(tag==='M'){
    if(/ligament/.test(n)) return 'ligament';
    if(/tensor fasciae/.test(n)) return 'muscle';
    if(/bursa|fascia|septum|aponeurosis|sheath|retinaculum|linea alba|iliotibial|tendinous arch|iliopectineal arch|tract/.test(n) && !/calcaneal tendon/.test(n)) return 'fascia';
    return 'muscle';
  }
  if(tag==='B') return /cartilage/.test(n) ? 'cartilage' : 'bone';
  if(/capsule/.test(n)) return 'capsule';
  if(/disc|menisc|labrum|symphysis|triradiate/.test(n)) return 'disc';
  return 'ligament';
}
export function regionByName(base: string): RegionKey | null {
  const n = base.toLowerCase().replace(/[()]/g,'');
  for(const [r,re] of RULES) if(re.test(n)) return r;
  return null;
}

export const GENERIC_CONDITIONS = ['Pain / tenderness (cause undetermined)','Swelling / mass / lesion','Post-operative follow-up','Other (specify in notes)'];

const DB: Record<TissueKey, Partial<Record<RegionKey | "_", string[]>>> = {
 bone:{
  head_neck:['Skull fracture','Mandibular fracture','Facial fracture (maxilla / zygoma / nasal)','Hyoid fracture','Osteomyelitis','Bone tumour / lytic lesion','Paget disease of bone'],
  spine:['Vertebral compression fracture','Burst fracture','Chance / flexion-distraction fracture','Spondylolysis (pars defect)','Spondylolisthesis','Spinal stenosis','Spondylosis / osteophytes','Scoliosis / kyphosis deformity','Vertebral osteomyelitis / discitis','Vertebral metastasis','Sacral insufficiency fracture','Coccydynia / coccyx fracture'],
  thorax_abdomen:['Rib fracture','Multiple rib fractures / flail segment','Sternal fracture','Stress fracture of rib','Costovertebral joint dysfunction','Pathological rib lesion'],
  shoulder:['Clavicle fracture','Scapular fracture','Acromioclavicular joint separation','Glenohumeral dislocation / instability','Glenoid bone loss (bony Bankart)','Os acromiale','Osteoarthritis (glenohumeral / AC)','Osteonecrosis','Bone tumour / lesion'],
  arm_elbow:['Proximal humerus fracture','Humeral shaft fracture','Supracondylar fracture','Olecranon fracture','Radial head fracture','Elbow dislocation','Osteochondritis dissecans (capitellum)','Heterotopic ossification','Osteoarthritis (elbow)','Osteomyelitis','Bone tumour / metastasis'],
  forearm_hand:['Distal radius fracture','Radius / ulna shaft fracture','Scaphoid fracture / non-union','Other carpal fracture / dislocation','Metacarpal fracture (e.g. boxer\u2019s)','Phalangeal fracture','Kienb\u00f6ck disease (lunate AVN)','Thumb CMC osteoarthritis','Osteomyelitis','Bone tumour'],
  pelvis_hip:['Acetabular fracture','Pelvic ring fracture','Pubic ramus fracture','Hip osteoarthritis','Femoroacetabular impingement (cam / pincer)','Developmental dysplasia of the hip','Sacroiliitis / SI joint dysfunction','Avascular necrosis (hip)','Osteitis pubis','Bone tumour / metastasis'],
  thigh:['Femoral neck fracture','Intertrochanteric fracture','Femoral shaft fracture','Distal femur fracture','Avascular necrosis of femoral head','Stress fracture (femur)','Osteoporosis / insufficiency fracture','Perthes disease / SCFE','Osteomyelitis','Osteosarcoma / bone metastasis'],
  knee_leg:['Tibial plateau fracture','Tibial shaft fracture','Fibula fracture','Patellar fracture','Patellar dislocation / instability','Knee osteoarthritis','Osteochondritis dissecans (knee)','Osgood-Schlatter disease','Tibial stress fracture','Genu varum / valgum deformity','Osteomyelitis','Bone tumour / metastasis'],
  ankle_foot:['Ankle fracture (malleolar)','Pilon fracture','Talus fracture / osteochondral lesion','Calcaneal fracture','Lisfranc injury','Metatarsal fracture (incl. Jones)','Phalangeal / toe fracture','Hallux valgus','Hallux rigidus','Charcot neuro-arthropathy','Haglund deformity / heel spur','Osteoarthritis (ankle / subtalar)','Osteomyelitis'],
  _:['Fracture','Osteoarthritis','Osteomyelitis','Bone tumour / metastasis','Osteoporosis']},
 muscle:{
  head_neck:['Cervical strain / whiplash','Torticollis / sternocleidomastoid strain','Myofascial pain / trigger points (neck)','Masseter / temporalis myofascial pain','TMJ-related myofascial pain','Masticatory muscle hypertrophy (bruxism)','Trismus / restricted mouth opening','Tension-type headache (pericranial muscle tenderness)','Cervicogenic headache (suboccipital strain)','Facial nerve palsy (facial muscle weakness)','Hemifacial spasm','Facial muscle laceration / trauma','Platysma band / strain','Suprahyoid / infrahyoid muscle strain','Extra-ocular muscle palsy / restriction','Ptosis (levator palpebrae dysfunction)'],
  spine:['Paraspinal muscle strain','Quadratus lumborum strain','Myofascial pain / trigger points','Acute muscle spasm','Atrophy / fatty infiltration'],
  thorax_abdomen:['Intercostal muscle strain','Rectus abdominis strain / diastasis','Oblique muscle strain','Abdominal wall / groin-related pain','Serratus posterior / anterior dysfunction'],
  shoulder:['Rotator cuff tear (full-thickness)','Rotator cuff tear (partial-thickness)','Rotator cuff tendinopathy / impingement','Calcific tendinitis','Deltoid strain','Trapezius strain / myofascial pain','Pectoralis major rupture','Scapular dyskinesis / winging','Latissimus dorsi strain'],
  arm_elbow:['Distal biceps tendon rupture','Long head of biceps tendinopathy / rupture','Triceps tendon rupture','Lateral epicondylitis (tennis elbow)','Medial epicondylitis (golfer\u2019s elbow)','Brachialis strain','Myositis ossificans','Muscle contusion / haematoma'],
  forearm_hand:['Flexor tendon injury / laceration','Extensor tendinopathy','De Quervain tenosynovitis','Trigger finger / thumb','Carpal tunnel syndrome','Forearm compartment syndrome','Forearm muscle strain','Intersection syndrome'],
  pelvis_hip:['Gluteal tendinopathy / GTPS','Gluteus medius tear','Piriformis syndrome','Iliopsoas strain / snapping hip','Adductor / groin strain','Hip abductor weakness (Trendelenburg)','Hip flexor tendinopathy','Pelvic floor muscle dysfunction'],
  thigh:['Hamstring strain / tear','Proximal hamstring avulsion','Quadriceps strain','Quadriceps tendon rupture','Adductor strain','Iliotibial band syndrome','Myositis ossificans','Thigh contusion / haematoma','Thigh compartment syndrome'],
  knee_leg:['Gastrocnemius strain (tennis leg)','Soleus strain','Patellar tendinopathy','Quadriceps tendinopathy','Medial tibial stress syndrome (shin splints)','Anterior compartment syndrome','Deep posterior compartment syndrome','Popliteus injury','Peroneal tendon injury'],
  ankle_foot:['Achilles tendinopathy','Achilles tendon rupture','Peroneal tendon tear / subluxation','Tibialis posterior tendon dysfunction','Flexor hallucis longus tendinopathy','Extensor tendinopathy','Plantar fasciitis','Intrinsic foot muscle strain'],
  _:['Muscle strain','Muscle tear / rupture','Tendinopathy','Contusion / haematoma','Compartment syndrome']},
 ligament:{
  head_neck:['Cervical ligament sprain','Atlanto-axial instability','TMJ ligament injury'],
  spine:['Ligament sprain','Ligamentum flavum hypertrophy','Posterior ligamentous complex injury','OPLL (posterior longitudinal ligament ossification)','Interspinous ligament injury','Sacroiliac ligament strain'],
  thorax_abdomen:['Costovertebral ligament sprain','Intercostal membrane injury','Ligament sprain'],
  shoulder:['AC ligament sprain (AC separation)','Coracoclavicular ligament rupture','Glenohumeral ligament injury / instability','Sternoclavicular ligament injury','Transverse humeral ligament injury (biceps instability)'],
  arm_elbow:['Ulnar collateral ligament (UCL) injury','Radial / lateral collateral ligament injury','Annular ligament injury (nursemaid\u2019s elbow)','Elbow instability'],
  forearm_hand:['Scapholunate ligament injury','Lunotriquetral ligament injury','Skier\u2019s / gamekeeper\u2019s thumb (thumb UCL)','Finger collateral ligament sprain','Wrist ligament sprain','Distal radio-ulnar joint instability'],
  pelvis_hip:['Sacroiliac ligament sprain','Iliofemoral / capsular ligament injury','Ligamentum teres tear','Sacrotuberous / sacrospinous strain','Pubic ligament injury'],
  knee_leg:['ACL tear','PCL tear','MCL sprain / tear','LCL / posterolateral corner injury','MPFL injury (patellar instability)','Syndesmotic (tibiofibular) injury','Interosseous membrane injury'],
  ankle_foot:['Lateral ankle sprain (ATFL / CFL)','Deltoid ligament sprain','High ankle sprain (syndesmosis)','Spring ligament injury','Lisfranc ligament injury','Plantar plate tear','Subtalar instability'],
  _:['Ligament sprain (grade I\u2013III)','Ligament rupture','Chronic instability']},
 disc:{
  head_neck:['TMJ disc displacement','Disc / cartilage degeneration'],
  spine:['Disc herniation / protrusion','Disc extrusion with radiculopathy','Degenerative disc disease','Annular tear','Discitis'],
  shoulder:['SLAP lesion','Bankart lesion (anterior labrum)','Posterior labral tear','AC / SC joint disc injury'],
  forearm_hand:['TFCC tear','DRUJ articular disc injury','Chondral lesion'],
  pelvis_hip:['Acetabular labral tear','Pubic symphysis diastasis / osteitis pubis','Chondral defect (hip)','Triradiate cartilage injury (paediatric)'],
  knee_leg:['Medial meniscus tear','Lateral meniscus tear','Meniscal root tear','Meniscal cyst','Discoid meniscus','Articular cartilage defect'],
  ankle_foot:['Osteochondral lesion of talus','Chondral defect'],
  _:['Cartilage / fibrocartilage tear','Degenerative change','Chondral defect']},
 cartilage:{_:['Costochondritis','Costochondral separation','Cartilage tumour (chondroma)','Cartilage degeneration / calcification']},
 capsule:{shoulder:['Adhesive capsulitis (frozen shoulder)','Capsular laxity / instability','Capsular tear','Synovitis / effusion','Septic arthritis'],
  _:['Capsulitis / capsular contracture','Capsular laxity / instability','Capsular tear','Synovitis / joint effusion','Septic arthritis','Haemarthrosis']},
 fascia:{shoulder:['Subacromial / subdeltoid bursitis','Fasciitis','Tenosynovitis'],
  arm_elbow:['Olecranon bursitis','Bicipitoradial bursitis','Fasciitis'],
  pelvis_hip:['Trochanteric bursitis','Iliopsoas bursitis','Ischial bursitis','Fasciitis'],
  thigh:['Iliotibial band syndrome','Fascia lata tear','Compartment syndrome'],
  knee_leg:['Prepatellar bursitis','Pes anserine bursitis','Infrapatellar bursitis','Popliteal (Baker) cyst','Compartment syndrome'],
  ankle_foot:['Retrocalcaneal bursitis','Plantar fasciitis','Flexor / peroneal tenosynovitis','Retinaculum injury'],
  _:['Bursitis','Fasciitis','Tenosynovitis / tendon sheath inflammation','Compartment syndrome','Fascial tear / hernia','Calcification']}};

/** Conditions offered for a structure: region-specific first, then generic ones. */
export function conditionsFor(tissue: TissueKey, region: RegionKey): string[] {
  return [...(DB[tissue][region] ?? DB[tissue]._ ?? []), ...GENERIC_CONDITIONS];
}

export type MeshInfo = { tag: string; base: string; side: "L" | "R" | "M"; label: string; tissue: TissueKey; region: RegionKey | null };

/** Parses "M~Biceps_brachii~L" into its parts; null for a mesh that is not anatomy. */
export function parseMeshName(name: string): MeshInfo | null {
  const seg = name.split("~");
  if (seg.length !== 3) return null;
  const tag = seg[0];
  const base = seg[1].replace(/_/g, " ").trim();
  const rawSide = seg[2].replace(/_\d+$/, "");
  const side = rawSide === "L" || rawSide === "R" ? rawSide : "M";
  const label = base + (side === "L" ? " (Left)" : side === "R" ? " (Right)" : "");
  return { tag, base, side, label, tissue: categorize(tag, base), region: regionByName(base) };
}

export const SIDE_LABEL = { L: "Left", R: "Right", M: "Midline" } as const;
