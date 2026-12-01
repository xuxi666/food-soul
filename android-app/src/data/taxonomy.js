/**
 * APP 自有分类元数据。
 * 只放稳定的文化分类与展示标签，不复制网页画册、CSS、组件或页面逻辑。
 * 菜品、社区、AI、Epicure 数据全部来自真实 API。
 */

export const CUISINES = [
  { id: 'chuan', name: '川菜', en: 'Sichuan', region: '四川 · 重庆', tagline: '一菜一格，百菜百味', desc: '善用花椒与辣椒，麻辣之外还有鱼香、怪味、糊辣等二十余种复合味型。', accent: '#c2452d' },
  { id: 'yue', name: '粤菜', en: 'Cantonese', region: '广东 · 香港', tagline: '清中求鲜，淡中求美', desc: '重食材本味与火候，蒸、浸、炖见功夫，调味克制而精准。', accent: '#b98a4a' },
  { id: 'lu', name: '鲁菜', en: 'Shandong', region: '山东', tagline: '咸鲜为骨，火候为魂', desc: '北方菜系的源头，讲究高汤、葱油与扒烧技法，味厚而不腻。', accent: '#9a7b3f' },
  { id: 'su', name: '苏菜', en: 'Jiangsu', region: '江苏', tagline: '刀工精细，浓油赤酱', desc: '淮扬与金陵并称，讲究刀法、火工与汤菜，甜咸之间拿捏精准。', accent: '#8f6f52' },
  { id: 'zhe', name: '浙菜', en: 'Zhejiang', region: '浙江', tagline: '清鲜雅致，时令为先', desc: '杭帮、宁波、绍兴三路并流，善用河鲜、笋、茶与黄酒。', accent: '#5f7f6a' },
  { id: 'min', name: '闽菜', en: 'Fujian', region: '福建', tagline: '汤菜见长，鲜醇为宗', desc: '善制汤与坛煨，红糟、虾油、沙茶入馔，味层叠而圆润。', accent: '#a2583f' },
  { id: 'xiang', name: '湘菜', en: 'Hunan', region: '湖南', tagline: '香辣浓烈，烟火气足', desc: '辣得直接，香得扎实，腊味、剁椒、豆豉是灵魂三件。', accent: '#b03a2e' },
  { id: 'hui', name: '徽菜', en: 'Anhui', region: '安徽', tagline: '重火功，善烧炖', desc: '山野食材与腌制发酵见长，一锅炭火慢炖出醇厚底味。', accent: '#7a6448' }
];

export const TASTES = [
  { id: 'mala', name: '麻辣鲜香', en: 'Numbing & Fiery', desc: '花椒的麻与辣椒的辣同时抵达，热油激出的香气托底。', color: '#d1462f', notes: ['麻', '辣', '香', '烫'] },
  { id: 'xiangla', name: '香辣浓烈', en: 'Aromatic Heat', desc: '辣得有香气、有层次，辣椒与油脂、发酵调味互相成全。', color: '#c0392b', notes: ['辣', '香', '干', '鲜'] },
  { id: 'suanla', name: '酸辣开胃', en: 'Sour & Hot', desc: '酸先行、辣随后，一口把胃口打开，收口干净。', color: '#d98324', notes: ['酸', '辣', '鲜', '爽'] },
  { id: 'qingxian', name: '清鲜本味', en: 'Pure & Fresh', desc: '几乎不用重调味，靠食材鲜度、火候与一口清汤说话。', color: '#6f9a86', notes: ['清', '鲜', '甜', '嫩'] },
  { id: 'xianxian', name: '咸鲜醇厚', en: 'Savory Depth', desc: '盐与鲜的骨架，高汤、酱油、葱油把味道垫得厚实。', color: '#a8813f', notes: ['咸', '鲜', '醇', '厚'] },
  { id: 'xiantian', name: '鲜甜柔和', en: 'Sweet & Mellow', desc: '甜不压鲜，酸不抢戏，糖醋之间是温柔的回甘。', color: '#c98a6b', notes: ['甜', '鲜', '润', '柔'] },
  { id: 'jiangxiang', name: '酱香浓郁', en: 'Deep Soy Aroma', desc: '豆瓣、黄豆酱、甜面酱在锅里炒出酱香，颜色与味道一起沉下去。', color: '#7d4f34', notes: ['酱', '香', '咸', '醇'] },
  { id: 'chunhou', name: '醇厚浓香', en: 'Rich & Lingering', desc: '长时间煨炖出的胶质与脂香，入口厚，回味长。', color: '#8a5a3b', notes: ['醇', '厚', '香', '浓'] }
];

export const CUISINE_BY_ID = Object.fromEntries(CUISINES.map((x) => [x.id, x]));
export const TASTE_BY_ID = Object.fromEntries(TASTES.map((x) => [x.id, x]));

export const DIFFICULTY_LABEL = { easy: '简单', medium: '中等', hard: '进阶' };

export const MOODS = [
  { id: 'treat', label: '想犒劳自己', icon: '✦' },
  { id: 'tired', label: '疲惫想暖胃', icon: '☾' },
  { id: 'heal', label: '清淡治愈', icon: '❋' },
  { id: 'happy', label: '开心想庆祝', icon: '✧' },
  { id: 'appetite', label: '胃口不太好', icon: '◌' },
  { id: 'new', label: '想吃点新鲜', icon: '✺' },
  { id: 'indecisive', label: '选择困难', icon: '？' },
  { id: 'reward', label: '认真吃一顿', icon: '❖' }
];

export const BUDGETS = [
  { id: 'under20', label: '20 元以内', short: '≤20' },
  { id: '20to50', label: '20–50 元', short: '20–50' },
  { id: '50to100', label: '50–100 元', short: '50–100' },
  { id: 'over100', label: '100 元以上', short: '100+' },
  { id: 'unlimited', label: '不限预算', short: '不限' }
];

export const PEOPLE = [
  { id: '', label: '不限' },
  { id: '1', label: '1 人' },
  { id: '2', label: '2 人' },
  { id: '3-4', label: '3–4 人' },
  { id: '5+', label: '5 人以上' }
];

export const SCENES = [
  { id: '', label: '不限' },
  { id: 'solo', label: '一人食' },
  { id: 'family', label: '家庭日常' },
  { id: 'friends', label: '朋友小聚' },
  { id: 'couple', label: '两个人吃' },
  { id: 'banquet', label: '请客宴席' },
  { id: 'home', label: '家常便饭' }
];

export const TIMES = [
  { id: '', label: '不限' },
  { id: '15', label: '15 分钟内' },
  { id: '30', label: '30 分钟内' },
  { id: '60', label: '1 小时内' }
];

export const DIETS = [
  { id: 'vegetarian', label: '素食' },
  { id: 'vegan', label: '纯素' },
  { id: 'nospicy', label: '不吃辣' },
  { id: 'lowoil', label: '少油' },
  { id: 'lowsugar', label: '少糖' },
  { id: 'lowsalt', label: '少盐' }
];

export const METHODS = ['炒', '炖', '煮', '蒸', '炸', '烤', '煎', '焖', '凉拌'];

export const QUICK_STARTS = [
  { id: 'spicy', kicker: '想吃点有冲击力的', title: '今天想吃辣', desc: '麻辣 / 香辣 · 适合朋友小聚' },
  { id: 'warm', kicker: '累了一天', title: '想喝口热汤', desc: '疲惫暖胃 · 一小时以内' },
  { id: 'quick', kicker: '不想折腾', title: '30 分钟开饭', desc: '简单快手 · 一人食也行' },
  { id: 'light', kicker: '想吃干净一点', title: '清淡一点', desc: '清鲜本味 · 少油偏好' },
  { id: 'new', kicker: '换换口味', title: '没吃过的新鲜味', desc: '地方菜系 · 预算放宽一点' }
];

export const POST_SORTS = [
  { id: 'latest', label: '最新' },
  { id: 'hot', label: '热门' },
  { id: 'discussed', label: '讨论最多' }
];

export const POST_KINDS = ['讨论', '菜谱分享', '提问', '角色话题'];

/* OpenAI 兼容服务商预设：只有公开 Base URL，不含任何密钥。 */
export const AI_PRESETS = [
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1', hint: 'deepseek-chat' },
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', hint: 'gpt-4o-mini' },
  { id: 'moonshot', label: 'Moonshot', baseUrl: 'https://api.moonshot.cn/v1', hint: 'moonshot-v1-8k' },
  { id: 'zhipu', label: '智谱（OpenAI 兼容）', baseUrl: 'https://open.bigmodel.cn/api/paas/v4', hint: 'glm-4-flash' },
  { id: 'custom', label: '自定义（OpenAI 兼容）', baseUrl: '', hint: '填写服务商文档里的模型 ID' }
];

export const KITCHEN_STYLES = [
  { id: 'home', label: '家常' },
  { id: 'refined', label: '精致' },
  { id: 'fusion', label: '融合' },
  { id: 'regional', label: '地方' },
  { id: 'snack', label: '小食' },
  { id: 'healthy', label: '轻食' },
  { id: 'random', label: '随缘' }
];

export const MUSIC_TRACKS = [
  { id: 'tokyo-lofi', file: '01-tokyo-lofi.mp3', title: '东京洛菲' },
  { id: 'warm-acoustic-guitar', file: '02-warm-acoustic-guitar.mp3', title: '暖声木吉他' },
  { id: 'ambient-lofi', file: '03-ambient-lofi.mp3', title: '环境洛菲' },
  { id: 'mountain-spring', file: '04-mountain-spring.mp3', title: '山泉笛声' },
  { id: 'bamboo-flute-guzheng', file: '05-bamboo-flute-guzheng.mp3', title: '竹笛与古筝' },
  { id: 'cozy-coffee', file: '06-cozy-coffee.mp3', title: '咖啡馆轻爵士' },
  { id: 'cozy-soulful', file: '07-cozy-soulful.mp3', title: '灵魂轻爵士' },
  { id: 'calm-piano', file: '08-calm-piano.mp3', title: '静谧钢琴' },
  { id: 'gentle-morning-keys', file: '09-gentle-morning-keys.mp3', title: '晨光轻钢琴' },
  { id: 'soft-piano', file: '10-soft-piano.mp3', title: '柔和钢琴' },
  { id: 'lofi-cafe', file: '11-lofi-cafe.mp3', title: '咖啡馆 Lofi' },
  { id: 'lofi-restaurant', file: '12-lofi-restaurant.mp3', title: '餐厅 Lofi' }
];

export function cuisineOf(dish) {
  return CUISINE_BY_ID[dish?.cuisine] || null;
}

export function tasteNames(dish) {
  return (dish?.tastes || []).map((id) => TASTE_BY_ID[id]?.name).filter(Boolean);
}