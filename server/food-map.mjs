/**
 * 美食地图的共享只读目录。
 *
 * 原则：
 * 1. 菜品只来自现有 src/data/dishes.js，不复制、不生成第二套菜品。
 * 2. 菜系/味型只来自现有 taxonomy。
 * 3. 菜品到城市是编辑整理结果，只收录能明确对应传统发源地或公认代表城市的菜；
 *    通用家常菜没有可靠城市归属时不强行上图。
 * 4. 城市坐标用于地图锚点，不冒充用户 GPS 或餐厅坐标。
 */
import fs from 'node:fs';
import path from 'node:path';
import { DISHES } from '../src/data/dishes.js';
import { CUISINE_BY_ID, CUISINES, TASTE_BY_ID, TASTES } from '../src/data/cuisines.js';
import { dishIdentityKeys, normalizeDishName } from './dish-identity.mjs';

const COVERAGE_FILE = path.join(process.cwd(), 'server/data/city-dish-coverage.json');
const CITY_COVERAGE = fs.existsSync(COVERAGE_FILE)
  ? JSON.parse(fs.readFileSync(COVERAGE_FILE, 'utf8'))
  : { meta: {}, stats: {}, cities: [] };

/** 省级行政区划代码与简称；与 APP 内置 GeoJSON 的 properties.adcode 对齐。 */
export const PROVINCES = [
  { id: '110000', name: '北京市', shortName: '北京', region: '华北' },
  { id: '120000', name: '天津市', shortName: '天津', region: '华北' },
  { id: '130000', name: '河北省', shortName: '河北', region: '华北' },
  { id: '140000', name: '山西省', shortName: '山西', region: '华北' },
  { id: '150000', name: '内蒙古自治区', shortName: '内蒙古', region: '华北' },
  { id: '210000', name: '辽宁省', shortName: '辽宁', region: '东北' },
  { id: '220000', name: '吉林省', shortName: '吉林', region: '东北' },
  { id: '230000', name: '黑龙江省', shortName: '黑龙江', region: '东北' },
  { id: '310000', name: '上海市', shortName: '上海', region: '华东' },
  { id: '320000', name: '江苏省', shortName: '江苏', region: '华东' },
  { id: '330000', name: '浙江省', shortName: '浙江', region: '华东' },
  { id: '340000', name: '安徽省', shortName: '安徽', region: '华东' },
  { id: '350000', name: '福建省', shortName: '福建', region: '华东' },
  { id: '360000', name: '江西省', shortName: '江西', region: '华东' },
  { id: '370000', name: '山东省', shortName: '山东', region: '华东' },
  { id: '410000', name: '河南省', shortName: '河南', region: '华中' },
  { id: '420000', name: '湖北省', shortName: '湖北', region: '华中' },
  { id: '430000', name: '湖南省', shortName: '湖南', region: '华中' },
  { id: '440000', name: '广东省', shortName: '广东', region: '华南' },
  { id: '450000', name: '广西壮族自治区', shortName: '广西', region: '华南' },
  { id: '460000', name: '海南省', shortName: '海南', region: '华南' },
  { id: '500000', name: '重庆市', shortName: '重庆', region: '西南' },
  { id: '510000', name: '四川省', shortName: '四川', region: '西南' },
  { id: '520000', name: '贵州省', shortName: '贵州', region: '西南' },
  { id: '530000', name: '云南省', shortName: '云南', region: '西南' },
  { id: '540000', name: '西藏自治区', shortName: '西藏', region: '西南' },
  { id: '610000', name: '陕西省', shortName: '陕西', region: '西北' },
  { id: '620000', name: '甘肃省', shortName: '甘肃', region: '西北' },
  { id: '630000', name: '青海省', shortName: '青海', region: '西北' },
  { id: '640000', name: '宁夏回族自治区', shortName: '宁夏', region: '西北' },
  { id: '650000', name: '新疆维吾尔自治区', shortName: '新疆', region: '西北' },
  { id: '710000', name: '台湾省', shortName: '台湾', region: '华东' },
  { id: '810000', name: '香港特别行政区', shortName: '香港', region: '华南' },
  { id: '820000', name: '澳门特别行政区', shortName: '澳门', region: '华南' }
];

/**
 * 城市坐标表。省会/直辖市用于“手动选城市”和 GPS 最近城市；
 * 有菜品归属的地级市用于地图锚点。坐标为城市中心附近，精确到约 1km，
 * 只适合地图展示，不作为导航或纠纷定位依据。
 */
export const CITIES = [
  { id: 'beijing', name: '北京', provinceId: '110000', coord: [116.4074, 39.9042] },
  { id: 'tianjin', name: '天津', provinceId: '120000', coord: [117.2008, 39.0842] },
  { id: 'shijiazhuang', name: '石家庄', provinceId: '130000', coord: [114.5149, 38.0428] },
  { id: 'cangzhou', name: '沧州', provinceId: '130000', coord: [116.8387, 38.3045], adcode: '130900', noDishNote: '沧州暂无已确认城市归属的站内菜品，地图保留定位与打卡入口。' },
  { id: 'taiyuan', name: '太原', provinceId: '140000', coord: [112.5489, 37.8706] },
  { id: 'huhehaote', name: '呼和浩特', provinceId: '150000', coord: [111.7492, 40.8426] },
  { id: 'shenyang', name: '沈阳', provinceId: '210000', coord: [123.4315, 41.8057] },
  { id: 'changchun', name: '长春', provinceId: '220000', coord: [125.3235, 43.8171] },
  { id: 'haerbin', name: '哈尔滨', provinceId: '230000', coord: [126.5349, 45.8038] },
  { id: 'shanghai', name: '上海', provinceId: '310000', coord: [121.4737, 31.2304] },
  { id: 'nanjing', name: '南京', provinceId: '320000', coord: [118.7969, 32.0603] },
  { id: 'suzhou', name: '苏州', provinceId: '320000', coord: [120.5853, 31.2989] },
  { id: 'yangzhou', name: '扬州', provinceId: '320000', coord: [119.4127, 32.3942] },
  { id: 'hangzhou', name: '杭州', provinceId: '330000', coord: [120.1551, 30.2741] },
  { id: 'ningbo', name: '宁波', provinceId: '330000', coord: [121.5503, 29.8746] },
  { id: 'shaoxing', name: '绍兴', provinceId: '330000', coord: [120.5820, 30.0303] },
  { id: 'hefei', name: '合肥', provinceId: '340000', coord: [117.2272, 31.8206] },
  { id: 'huangshan', name: '黄山', provinceId: '340000', coord: [118.3376, 29.7147] },
  { id: 'jixi', name: '绩溪', provinceId: '340000', coord: [118.5785, 30.0675] },
  { id: 'fuzhou', name: '福州', provinceId: '350000', coord: [119.2965, 26.0745] },
  { id: 'xiamen', name: '厦门', provinceId: '350000', coord: [118.0894, 24.4798] },
  { id: 'nanchang', name: '南昌', provinceId: '360000', coord: [115.8582, 28.6829] },
  { id: 'jinan', name: '济南', provinceId: '370000', coord: [117.1201, 36.6512] },
  { id: 'qingdao', name: '青岛', provinceId: '370000', coord: [120.3826, 36.0671] },
  { id: 'zibo', name: '淄博', provinceId: '370000', coord: [118.0476, 36.8135] },
  { id: 'dezhou', name: '德州', provinceId: '370000', coord: [116.3575, 37.4355] },
  { id: 'zhengzhou', name: '郑州', provinceId: '410000', coord: [113.6254, 34.7466] },
  { id: 'wuhan', name: '武汉', provinceId: '420000', coord: [114.3054, 30.5931] },
  { id: 'changsha', name: '长沙', provinceId: '430000', coord: [112.9388, 28.2282] },
  { id: 'xiangtan', name: '湘潭', provinceId: '430000', coord: [112.9440, 27.8297] },
  { id: 'yongzhou', name: '永州', provinceId: '430000', coord: [111.6134, 26.4204] },
  { id: 'xiangxi', name: '湘西', provinceId: '430000', coord: [109.7397, 28.3119] },
  { id: 'guangzhou', name: '广州', provinceId: '440000', coord: [113.2644, 23.1291] },
  { id: 'foshan', name: '佛山', provinceId: '440000', coord: [113.1214, 23.0215] },
  { id: 'shunde', name: '顺德', provinceId: '440000', coord: [113.2933, 22.8052] },
  { id: 'nanning', name: '南宁', provinceId: '450000', coord: [108.3669, 22.8170] },
  { id: 'haikou', name: '海口', provinceId: '460000', coord: [110.1983, 20.0440] },
  { id: 'chongqing', name: '重庆', provinceId: '500000', coord: [106.5516, 29.5630] },
  { id: 'chengdu', name: '成都', provinceId: '510000', coord: [104.0665, 30.5723] },
  { id: 'guiyang', name: '贵阳', provinceId: '520000', coord: [106.6302, 26.6477] },
  { id: 'kunming', name: '昆明', provinceId: '530000', coord: [102.8329, 24.8801] },
  { id: 'lasa', name: '拉萨', provinceId: '540000', coord: [91.1409, 29.6456] },
  { id: 'xian', name: '西安', provinceId: '610000', coord: [108.9398, 34.3416] },
  { id: 'lanzhou', name: '兰州', provinceId: '620000', coord: [103.8343, 36.0611] },
  { id: 'xining', name: '西宁', provinceId: '630000', coord: [101.7782, 36.6171] },
  { id: 'yinchuan', name: '银川', provinceId: '640000', coord: [106.2309, 38.4872] },
  { id: 'wulumuqi', name: '乌鲁木齐', provinceId: '650000', coord: [87.6168, 43.8256] },
  { id: 'taipei', name: '台北', provinceId: '710000', coord: [121.5654, 25.0330] },
  { id: 'xianggang', name: '香港', provinceId: '810000', coord: [114.1694, 22.3193] },
  { id: 'aomen', name: '澳门', provinceId: '820000', coord: [113.5439, 22.1987] }
];

function shortCityName(name) {
  return String(name || '')
    .replace(/市$|地区$|盟$|特别行政区$/u, '')
    .replace(/自治州$/u, '')
    .replace(/(蒙古族|回族|藏族|维吾尔族|苗族|侗族|布依族|彝族|白族|傣族|景颇族|傈僳族|哈尼族|壮族|土家族|朝鲜族|柯尔克孜|哈萨克|羌族)+$/u, '');
}

const legacyAdcodes = new Set(
  CITIES.flatMap((city) => {
    if (city.adcode) return [city.adcode];
    const match = CITY_COVERAGE.cities.find((entry) => entry.legacyCityId === city.id);
    return match ? [match.adcode] : [];
  })
);
const addedCoverageCities = CITY_COVERAGE.cities
  .filter((city) => !legacyAdcodes.has(city.adcode))
  .map((city) => ({
    id: `c${city.adcode}`,
    name: shortCityName(city.name),
    provinceId: city.provinceAdcode,
    coord: city.center,
    adcode: city.adcode,
    level: city.level
  }));
CITIES.push(...addedCoverageCities);

// 给历史城市补上 adcode，区县边界与覆盖台账使用同一套行政区划代码。
for (const entry of CITY_COVERAGE.cities) {
  const city = CITIES.find((item) => item.id === entry.legacyCityId || item.adcode === entry.adcode);
  if (city && !city.adcode) city.adcode = entry.adcode;
}

/**
 * 菜品 → 城市。规则：
 * - 只用“传统发源地”或“业界公认代表城市”，不做菜系默认省份的机械分配。
 * - 查不到可靠城市的菜不收录，地图会明确显示“未收录城市”。
 * - placeNote 是编辑说明，方便后续复核；不是官方认定。
 */
export const DISH_PLACES = {
  'mapo-tofu': { cityId: 'chengdu', placeNote: '陈麻婆豆腐传统发源地：成都' },
  'shui-zhu-yu': { cityId: 'chongqing', placeNote: '重庆江湖菜代表' },
  'bai-qie-ji': { cityId: 'guangzhou', placeNote: '粤菜代表城市：广州' },
  'tang-cu-li-yu': { cityId: 'jinan', placeNote: '鲁菜传统代表城市：济南' },
  'cong-shao-hai-shen': { cityId: 'jinan', placeNote: '鲁菜经典葱烧技法代表城市：济南' },
  'song-shu-gui-yu': { cityId: 'suzhou', placeNote: '苏帮菜代表：苏州' },
  'shi-zi-tou': { cityId: 'yangzhou', placeNote: '扬州狮子头' },
  'xi-hu-cu-yu': { cityId: 'hangzhou', placeNote: '杭州西湖传统名菜' },
  'long-jing-xia-ren': { cityId: 'hangzhou', placeNote: '杭州龙井茶入馔代表' },
  'fo-tiao-qiang': { cityId: 'fuzhou', placeNote: '闽菜首席代表：福州' },
  'li-zhi-rou': { cityId: 'fuzhou', placeNote: '闽菜福州传统甜酸味型' },
  'duo-jiao-yu-tou': { cityId: 'changsha', placeNote: '湖南剁椒鱼头，长沙为代表城市' },
  'xiao-chao-huang-niu-rou': { cityId: 'changsha', placeNote: '长沙小炒代表' },
  'chou-gui-yu': { cityId: 'huangshan', placeNote: '徽州臭鳜鱼传统发源地' },
  'huang-shan-dun-ge': { cityId: 'huangshan', placeNote: '黄山传统炖菜' },
  'yangzhi-ganlu': { cityId: 'xianggang', placeNote: '港式甜品代表' },
  huiguorou: { cityId: 'chengdu', placeNote: '川菜家常代表城市：成都' },
  gongbaojiding: { cityId: 'chengdu', placeNote: '川菜代表城市：成都' },
  yuxiangrousi: { cityId: 'chengdu', placeNote: '川菜鱼香味型代表城市：成都' },
  fupifeipian: { cityId: 'chengdu', placeNote: '成都传统名菜' },
  'guangshi-shaoe': { cityId: 'guangzhou', placeNote: '广式烧腊代表城市：广州' },
  'laohuo-liangtang': { cityId: 'guangzhou', placeNote: '广府老火汤代表' },
  'mizhi-chashao': { cityId: 'guangzhou', placeNote: '广式叉烧代表城市：广州' },
  xiajiao: { cityId: 'guangzhou', placeNote: '广式早茶代表城市：广州' },
  'ganchao-hefen': { cityId: 'guangzhou', placeNote: '广府干炒牛河代表' },
  'dazhu-gansi': { cityId: 'yangzhou', placeNote: '淮扬菜代表：扬州' },
  yanshuiya: { cityId: 'nanjing', placeNote: '南京盐水鸭' },
  'yangzhou-chaofan': { cityId: 'yangzhou', placeNote: '扬州炒饭' },
  'wensi-doufu': { cityId: 'yangzhou', placeNote: '淮扬刀工代表：扬州' },
  'xiefen-shizitou': { cityId: 'yangzhou', placeNote: '淮扬蟹粉狮子头' },
  'jiuzhuan-dachang': { cityId: 'jinan', placeNote: '鲁菜经典：济南' },
  'youmen-daxia': { cityId: 'qingdao', placeNote: '鲁菜胶东海鲜代表城市：青岛' },
  'dezhou-paji': { cityId: 'dezhou', placeNote: '德州扒鸡发源地' },
  'naitang-pucai': { cityId: 'jinan', placeNote: '鲁菜奶汤代表城市：济南' },
  'sixi-wanzi': { cityId: 'jinan', placeNote: '鲁菜宴席代表城市：济南' },
  'guota-doufu': { cityId: 'jinan', placeNote: '鲁菜锅塌技法代表城市：济南' },
  'boshan-suguo': { cityId: 'zibo', placeNote: '淄博博山传统酥锅' },
  'bazi-rou': { cityId: 'jinan', placeNote: '济南把子肉' },
  'nongjia-xiaochaorou': { cityId: 'changsha', placeNote: '湖南小炒代表城市：长沙' },
  'lajiao-chaorou': { cityId: 'changsha', placeNote: '湘菜辣椒炒肉代表城市：长沙' },
  'lawei-hezheng': { cityId: 'changsha', placeNote: '湘菜腊味代表城市：长沙' },
  'dongan-ziji': { cityId: 'yongzhou', placeNote: '永州东安子鸡发源地' },
  'yongzhou-xueya': { cityId: 'yongzhou', placeNote: '永州血鸭发源地' },
  'maoshi-hongshaorou': { cityId: 'xiangtan', placeNote: '韶山毛氏红烧肉，湘潭代表' },
  'kouwei-xia': { cityId: 'changsha', placeNote: '长沙口味虾' },
  'xiangxi-waipocai': { cityId: 'xiangxi', placeNote: '湘西外婆菜' },
  zuipaigu: { cityId: 'fuzhou', placeNote: '闽菜福州醉排骨' },
  hongzaoyu: { cityId: 'fuzhou', placeNote: '闽菜红糟代表城市：福州' },
  'fujian-yuwan': { cityId: 'fuzhou', placeNote: '福州鱼丸' },
  'haili-jian': { cityId: 'xiamen', placeNote: '闽南海蛎煎代表城市：厦门' },
  'jitang-cuhaibang': { cityId: 'fuzhou', placeNote: '闽菜鸡汤汆海蚌' },
  'danzao-xiangluopian': { cityId: 'fuzhou', placeNote: '闽菜淡糟香螺片' },
  'taiji-yuni': { cityId: 'fuzhou', placeNote: '福州太极芋泥' },
  'fuzhou-xianmian': { cityId: 'fuzhou', placeNote: '福州线面' },
  'xuecai-datanghuangyu': { cityId: 'ningbo', placeNote: '宁波雪菜大汤黄鱼' },
  'hangzhou-jiangya': { cityId: 'hangzhou', placeNote: '杭州酱鸭' },
  'ganzha-xiangling': { cityId: 'hangzhou', placeNote: '杭州干炸响铃' },
  'songshao-yugeng': { cityId: 'hangzhou', placeNote: '杭州宋嫂鱼羹' },
  'pianer-chuan': { cityId: 'hangzhou', placeNote: '杭州片儿川' },
  maodoufu: { cityId: 'huangshan', placeNote: '徽州毛豆腐' },
  'huizhou-hongshaorou': { cityId: 'huangshan', placeNote: '徽州红烧肉' },
  'wenzheng-shansun': { cityId: 'huangshan', placeNote: '徽州问政山笋' },
  'daoban-xiang': { cityId: 'huangshan', placeNote: '徽州刀板香' },
  'hushi-yipinguo': { cityId: 'jixi', placeNote: '胡适故里绩溪一品锅' },
  'huizhou-yuanzi': { cityId: 'huangshan', placeNote: '徽州圆子' },
  'huotui-dunjiayu': { cityId: 'huangshan', placeNote: '徽州火腿炖甲鱼' },
  'li-hongzhang-zahui': { cityId: 'hefei', placeNote: '李鸿章杂烩，合肥代表' },
  huoguo: { cityId: 'chongqing', placeNote: '重庆火锅' },
  laziji: { cityId: 'chongqing', placeNote: '重庆歌乐山辣子鸡' },
  suancaiyu: { cityId: 'chongqing', placeNote: '重庆江湖菜酸菜鱼' },
  'dongpo-pork': { cityId: 'hangzhou', placeNote: '杭州东坡肉' },
  'cong-oil-noodle': { cityId: 'shanghai', placeNote: '上海葱油拌面' },
  xiaolongbao: { cityId: 'shanghai', placeNote: '上海南翔小笼代表' },
  yanduxian: { cityId: 'shanghai', placeNote: '上海腌笃鲜' },
  'mapo-qiezi': { cityId: 'chengdu', placeNote: '川菜鱼香茄子代表城市：成都' },
  choudoufu: { cityId: 'changsha', placeNote: '长沙臭豆腐' },
  'suancai-fen': { cityId: 'chongqing', placeNote: '重庆酸辣粉' },
  'lazhi-chaofan': { cityId: 'guangzhou', placeNote: '广式腊味煲仔饭代表' },
  tangyuan: { cityId: 'ningbo', placeNote: '宁波黑芝麻汤圆' },
  shuangpinai: { cityId: 'shunde', placeNote: '顺德双皮奶' },
  'hongdou-shayong': { cityId: 'guangzhou', placeNote: '广式红豆沙' },
  'beijing-kaoya': { cityId: 'beijing', placeNote: '北京烤鸭' },
  'tianjin-jianbing': { cityId: 'tianjin', placeNote: '天津煎饼馃子' },
  'hebei-lvrou': { cityId: 'c130600', placeNote: '保定、河间一带的驴肉火烧代表；以保定市为城市锚点，不宣称唯一发源地' },
  'shanxi-daoxiaomian': { cityId: 'c140200', placeNote: '山西刀削面以大同为代表城市之一，不宣称唯一发源地' },
  'neimenggu-shoubarou': { cityId: 'c150700', placeNote: '呼伦贝尔草原手把肉代表；内蒙古多地共有，不宣称唯一发源地' },
  'liaoning-laobian-jiaozi': { cityId: 'shenyang', placeNote: '沈阳老边饺子，城市代表' },
  'jilin-yanji-lengmian': { cityId: 'c222400', placeNote: '延边州延吉冷面代表；延吉为县级市，地图锚定延边州' },
  'heilongjiang-guobaorou': { cityId: 'haerbin', placeNote: '哈尔滨锅包肉，城市代表' },
  'jiangxi-nanchang-banfen': { cityId: 'nanchang', placeNote: '南昌拌粉，城市代表' },
  'henan-huimian': { cityId: 'zhengzhou', placeNote: '郑州烩面，城市代表之一，不宣称唯一发源地' },
  'hubei-reganmian': { cityId: 'wuhan', placeNote: '武汉热干面，城市代表' },
  'guangxi-guilin-mifen': { cityId: 'c450300', placeNote: '桂林米粉，城市代表' },
  'guizhou-suantangyu': { cityId: 'c522600', placeNote: '黔东南酸汤鱼代表；以黔东南州为城市锚点，不宣称唯一发源地' },
  'yunnan-guoqiao-mixian': { cityId: 'c532500', placeNote: '红河州过桥米线代表；蒙自为县级市，地图锚定红河州' },
  'xizang-zanba': { cityId: 'lasa', placeNote: '拉萨糌粑，城市代表之一；藏族地区共有，不宣称唯一发源地' },
  'shaanxi-roujiamo': { cityId: 'xian', placeNote: '西安肉夹馍，城市代表之一，不宣称唯一发源地' },
  'gansu-lanzhou-niuroumian': { cityId: 'lanzhou', placeNote: '兰州牛肉面，城市代表' },
  'qinghai-niangpi': { cityId: 'xining', placeNote: '西宁酿皮，城市代表之一' },
  'ningxia-shouzhuayangrou': { cityId: 'yinchuan', placeNote: '银川手抓羊肉，城市代表之一' },
  'xinjiang-dapanji': { cityId: 'c654200', placeNote: '塔城地区沙湾大盘鸡代表；以塔城地区为城市锚点，不宣称唯一发源地' },
  'hainan-wenchangji': { cityId: 'c469005', placeNote: '海南文昌鸡，以文昌市为城市锚点；海南多地共有，不宣称唯一发源地' },
  'aomen-putaodanta': { cityId: 'aomen', placeNote: '澳门葡式蛋挞' }
};

const PROVINCE_BY_ID = new Map(PROVINCES.map((p) => [p.id, p]));
const CITY_BY_ID = new Map(CITIES.map((c) => [c.id, c]));
const DISH_BY_ID = new Map(DISHES.map((d) => [d.id, d]));

function cityPublic(city) {
  const province = PROVINCE_BY_ID.get(city.provinceId);
  return {
    id: city.id,
    name: city.name,
    provinceId: city.provinceId,
    provinceName: province?.shortName || '',
    provinceFullName: province?.name || '',
    coord: city.coord,
    adcode: city.adcode || '',
    dishCount: 0,
    checkinCount: 0,
    ...(city.noDishNote ? { note: city.noDishNote } : {})
  };
}

function dishPublic(dish, place) {
  const city = place ? CITY_BY_ID.get(place.cityId) : null;
  const province = city ? PROVINCE_BY_ID.get(city.provinceId) : null;
  return {
    id: dish.id,
    markerId: `${dish.id}@${city?.id || 'unplaced'}`,
    dishId: dish.id,
    name: dish.name,
    nameEn: dish.nameEn || '',
    image: dish.image || '',
    alt: dish.alt || dish.name,
    oneLiner: dish.oneLiner || '',
    cuisine: dish.cuisine || '',
    cuisineName: CUISINE_BY_ID[dish.cuisine]?.name || '',
    tastes: Array.isArray(dish.tastes) ? dish.tastes : [],
    tasteNames: (dish.tastes || []).map((id) => TASTE_BY_ID[id]?.name).filter(Boolean),
    cityId: city?.id || '',
    cityName: city?.name || '',
    coord: Array.isArray(city?.coord) ? city.coord : null,
    coordSource: 'city-center',
    provinceId: province?.id || '',
    provinceName: province?.shortName || '',
    coverageScope: 'city',
    coverageKind: 'city',
    coverageNote: place?.placeNote || '',
    placeNote: place?.placeNote || ''
  };
}

function coverageDishPublic(dish, city, coverageCity, entry) {
  const province = PROVINCE_BY_ID.get(city.provinceId);
  return {
    id: dish.id,
    markerId: `${dish.id}@${city.id}`,
    dishId: dish.id,
    name: dish.name,
    nameEn: dish.nameEn || '',
    image: dish.image || '',
    alt: dish.alt || dish.name,
    oneLiner: dish.oneLiner || '',
    cuisine: dish.cuisine || '',
    cuisineName: CUISINE_BY_ID[dish.cuisine]?.name || '',
    tastes: Array.isArray(dish.tastes) ? dish.tastes : [],
    tasteNames: (dish.tastes || []).map((id) => TASTE_BY_ID[id]?.name).filter(Boolean),
    cityId: city.id,
    cityName: city.name,
    coord: Array.isArray(city.coord) ? city.coord : null,
    coordSource: 'city-center',
    provinceId: province?.id || '',
    provinceName: province?.shortName || '',
    coverageScope: coverageCity.coverageKind === 'city' ? 'city' : coverageCity.coverageKind,
    coverageKind: coverageCity.coverageKind,
    coverageNote: entry.placeNote || entry.source?.placeNote || `${city.name}城市代表菜`,
    source: entry.source || null,
    reviewStatus: entry.reviewStatus || '',
    placeNote: entry.source?.placeNote || `城市代表菜：${city.name}`
  };
}

const allDishById = new Map(DISHES.map((dish) => [dish.id, dish]));
const coverageCityToCity = new Map();
for (const entry of CITY_COVERAGE.cities) {
  const city =
    CITY_BY_ID.get(entry.legacyCityId) ||
    CITIES.find((item) => item.adcode === entry.adcode) ||
    CITY_BY_ID.get(`c${entry.adcode}`);
  if (city) coverageCityToCity.set(entry.adcode, city);
}

/**
 * 严格代表菜候选只接受“本城专属”记录：
 * - status=covered 且 coverageKind=city；
 * - 菜品有图、有明确城市锚点；
 * - 不再把所属地级市/省份的 fallback 当成该城代表菜。
 *
 * 历史县级锚点（绩溪、顺德）保留原有明确归属，但不计入 732 目标城市覆盖率。
 */
function strictCandidateScore(candidate) {
  const { dish, city, entry, coverageDish, place } = candidate;
  let score = 0;
  // 编辑维护的显式归属优先于台账里的泛化候选。
  if (place?.cityId === city.id) score += 10000;
  if (coverageDish?.confidence === 'high') score += 500;
  if (coverageDish?.reviewStatus) score += 50;
  if (coverageDish?.source?.type) score += 10;
  if (entry?.coverageKind === 'city') score += 5;
  if (dish.image) score += 2;
  return score;
}

const strictCandidates = [];
const strictCandidateDishIds = new Set();

for (const entry of CITY_COVERAGE.cities) {
  if (entry.status !== 'covered' || entry.coverageKind !== 'city') continue;
  const city = coverageCityToCity.get(entry.adcode);
  if (!city) continue;
  for (const coverageDish of entry.dishes || []) {
    const dish = allDishById.get(coverageDish.dishId);
    if (!dish || !coverageDish.imageExists) continue;
    // 如果一条显式记录被标成了 regional/prefecture，不能借 covered 外壳进入严格地图。
    if (coverageDish.scope && coverageDish.scope !== 'city') continue;
    if (strictCandidateDishIds.has(dish.id)) continue;
    strictCandidateDishIds.add(dish.id);
    strictCandidates.push({
      dish,
      city,
      entry,
      coverageDish,
      place: DISH_PLACES[dish.id] || null,
      origin: 'coverage'
    });
  }
}

// 历史城市/县级单位/特别行政区不在 732 口径内，保留明确归属，避免旧链接失效。
for (const dish of DISHES) {
  const place = DISH_PLACES[dish.id];
  if (!place || strictCandidateDishIds.has(dish.id)) continue;
  const city = CITY_BY_ID.get(place.cityId);
  if (!city || !dish.image) continue;
  strictCandidateDishIds.add(dish.id);
  strictCandidates.push({
    dish,
    city,
    entry: null,
    coverageDish: null,
    place,
    origin: 'legacy'
  });
}

/**
 * 用“菜品身份”而不是单纯 dishId 做唯一性分组：
 * 同一 dishId、同一菜名、别名、不同全半角/空格/标点写法，都会进入同一组。
 * 每组只保留一个最有可靠归属的候选，其他候选只记录冲突，不进入地图。
 */
const identityBuckets = new Map();
for (const candidate of strictCandidates) {
  const keys = new Set(dishIdentityKeys(candidate.dish));
  keys.add(`id:${candidate.dish.id}`);
  for (const key of keys) {
    const bucket = identityBuckets.get(key) || [];
    bucket.push(candidate);
    identityBuckets.set(key, bucket);
  }
}

const visitedCandidates = new Set();
const strictWinnerCandidates = [];
const strictRejectedCandidates = [];
const orderedCandidates = strictCandidates.slice().sort((a, b) => {
  const diff = strictCandidateScore(b) - strictCandidateScore(a);
  if (diff) return diff;
  return String(a.city.id).localeCompare(String(b.city.id));
});

for (const candidate of orderedCandidates) {
  if (visitedCandidates.has(candidate)) continue;
  // 收集所有通过菜名/别名/id 连通的候选，避免 A-B、B-C 的间接重复漏掉。
  const group = [];
  const queue = [candidate];
  const seenGroup = new Set();
  while (queue.length) {
    const current = queue.shift();
    if (seenGroup.has(current)) continue;
    seenGroup.add(current);
    group.push(current);
    for (const key of dishIdentityKeys(current.dish)) {
      for (const linked of identityBuckets.get(key) || []) {
        if (!seenGroup.has(linked)) queue.push(linked);
      }
    }
    for (const linked of identityBuckets.get(`id:${current.dish.id}`) || []) {
      if (!seenGroup.has(linked)) queue.push(linked);
    }
  }
  for (const member of group) visitedCandidates.add(member);
  const winner = group.slice().sort((a, b) => {
    const diff = strictCandidateScore(b) - strictCandidateScore(a);
    if (diff) return diff;
    return String(a.city.id).localeCompare(String(b.city.id));
  })[0];
  strictWinnerCandidates.push(winner);
  for (const member of group) {
    if (member !== winner) {
      strictRejectedCandidates.push({
        dishId: member.dish.id,
        name: member.dish.name,
        cityId: member.city.id,
        cityName: member.city.name,
        winnerCityId: winner.city.id,
        winnerCityName: winner.city.name,
        reason: 'dish-identity-already-owned'
      });
    }
  }
}

const mappedDishes = strictWinnerCandidates.map((candidate) =>
  candidate.entry && candidate.coverageDish
    ? coverageDishPublic(
        candidate.dish,
        candidate.city,
        candidate.entry,
        {
          ...candidate.coverageDish,
          confidence: candidate.coverageDish.confidence || 'high',
          reviewStatus: candidate.coverageDish.reviewStatus || 'strict-city-owner'
        }
      )
    : dishPublic(candidate.dish, {
        ...candidate.place,
        placeNote: candidate.place?.placeNote || `明确城市归属：${candidate.city.name}`
      })
);

const mappedDishIds = new Set(mappedDishes.map((dish) => dish.dishId));
const unmappedDishes = DISHES.filter((dish) => !mappedDishIds.has(dish.id)).map((dish) => ({
  id: dish.id,
  name: dish.name,
  cuisine: dish.cuisine
}));

const cityDishCounts = new Map();
for (const dish of mappedDishes) {
  cityDishCounts.set(dish.cityId, (cityDishCounts.get(dish.cityId) || 0) + 1);
}

const mappedDishIdSet = new Set(mappedDishes.map((dish) => dish.dishId));
const mappedCityIdSet = new Set(mappedDishes.map((dish) => dish.cityId).filter(Boolean));

const targetCoverageCities = new Set(
  CITY_COVERAGE.cities.map((entry) => coverageCityToCity.get(entry.adcode)?.id).filter(Boolean)
);
const filledTargetCityIds = new Set(
  strictWinnerCandidates
    .map((candidate) => candidate.city.id)
    .filter((cityId) => targetCoverageCities.has(cityId))
);
const legacyExtraCandidates = strictWinnerCandidates.filter(
  (candidate) => !targetCoverageCities.has(candidate.city.id)
);

/**
 * 严格覆盖率：只统计 732 个目标城市中有“本城专属、唯一归属”记录的城市。
 * 688 个没有可靠本城菜的城市保持空白，不用区域 fallback 填满。
 */
export const STRICT_COVERAGE = {
  total: CITY_COVERAGE.cities.length,
  covered: filledTargetCityIds.size,
  coveredRegional: 0,
  coveredCitySpecific: filledTargetCityIds.size,
  filled: filledTargetCityIds.size,
  blank: CITY_COVERAGE.cities.length - filledTargetCityIds.size,
  pending: CITY_COVERAGE.cities.length - filledTargetCityIds.size,
  regional: 0,
  displayable: filledTargetCityIds.size,
  uniqueDishTotal: mappedDishIdSet.size,
  representativeRelations: mappedDishes.length,
  representableCityTotal: mappedCityIdSet.size,
  legacyExtras: legacyExtraCandidates.length,
  duplicateDishConflicts: strictRejectedCandidates.length,
  duplicateRemoved: strictRejectedCandidates.length,
  aliasCollisionCount: 0,
  coverageRate: Number((filledTargetCityIds.size / Math.max(CITY_COVERAGE.cities.length, 1)).toFixed(4)),
  displayableRate: Number((filledTargetCityIds.size / Math.max(CITY_COVERAGE.cities.length, 1)).toFixed(4)),
  previousRelationTotal: Number(CITY_COVERAGE.stats?.dishAssociations || 0),
  fallbackRemoved: Math.max(0, Number(CITY_COVERAGE.stats?.dishAssociations || 0) - mappedDishes.length)
};

export const STRICT_REPRESENTATIVES = {
  stats: STRICT_COVERAGE,
  dishes: mappedDishes.map((dish) => ({
    dishId: dish.dishId,
    name: dish.name,
    cityId: dish.cityId,
    cityName: dish.cityName,
    markerId: dish.markerId
  })),
  rejected: strictRejectedCandidates
};

const strictCoverageMeta = {
  ...(CITY_COVERAGE.meta || {}),
  representativeMode: 'strict-unique-city-owner',
  representativeRule:
    '只接收 status=covered 且 coverageKind=city 的本城专属记录；按 NFKC 归一化菜名、app aliases 与 dishId 三路校验唯一归属；同一道菜只在一个城市作为代表菜展示。没有可靠本城来源的城市留白。',
  coverageRule:
    '严格模式：status=covered 且 coverageKind=city 才进入地图；不做地级市/省份 fallback。每道菜只保留一个最有可靠依据的城市归属。',
  disclaimer:
    '严格代表菜模式：44 个目标城市有本城专属代表菜，688 个目标城市没有可靠本城来源，保持空白；普通菜品图鉴仍完整保留，未被删除。',
  blankReason: '没有通过城市专属来源校验的代表菜，保持空白，不使用所属地级市/省份 fallback 填充。',
  updatedAt: '2026-12-01'
};

export const MAP_META = {
  dishTotal: DISHES.length,
  // 109 道图鉴菜是“菜品”口径；103 条是严格唯一归属后的“城市代表图”口径。
  mappedDishTotal: mappedDishIdSet.size,
  mappedRelationTotal: mappedDishes.length,
  mappedCityTotal: mappedCityIdSet.size,
  unmappedDishTotal: unmappedDishes.length,
  unmappedDishes,
  coverage: STRICT_COVERAGE,
  coverageMeta: strictCoverageMeta,
  mappingRule:
    '严格城市代表菜：每道菜只归属一个最有可靠依据的城市；全国统一按菜名、别名、不同写法与 dishId 校验唯一性；没有可靠本城来源的城市保持空白，不使用地区 fallback 冒充本城代表。',
  representativeRule:
    '同一道菜不能因关联多个城市而重复展示；多地域特色菜保留地域标签，但地图只在一个城市展示。',
  noFallbackNote:
    '所属地级市/省份代表菜不再作为城市代表菜上图；普通菜品图鉴仍完整保留。',
  geoSource:
    '底图：高德地图 GCJ-02 栅格瓦片（当前为未配置正式 key 的内测接入）；行政区划：阿里云 DataV.GeoAtlas；逆地理：BigDataCloud（GeoNames/OpenStreetMap）',
  geoLicenseNote:
    '当前底图不是正式授权的高德/腾讯商用底图，DataV GeoJSON 也未附审图号；正式上架前必须替换为有审图号的标准地图、取得底图服务授权，并完成个人信息与位置合规审核。',
  reverseGeoNote:
    '定位坐标来自设备 GPS（WGS84），只在前台使用；地图显示转换为 GCJ-02。逆地理只把省市区街道用于本次展示，不写入公开精确位置。',
  cityCoordNote:
    '城市坐标是城市中心附近，菜品标记是“地域代表菜品”，不是餐厅坐标；没有真实餐厅数据时不会伪装成餐馆。',
  updatedAt: '2026-12-01'
};

export function listProvinces() {
  return PROVINCES.map((p) => ({ ...p }));
}

export function listCities() {
  return CITIES.map((city) => {
    const item = cityPublic(city);
    item.dishCount = cityDishCounts.get(city.id) || 0;
    return item;
  });
}

export function findCity(id) {
  const city = CITY_BY_ID.get(String(id || ''));
  if (!city) return null;
  const item = cityPublic(city);
  item.dishCount = cityDishCounts.get(city.id) || 0;
  return item;
}

export function findProvince(id) {
  const p = PROVINCE_BY_ID.get(String(id || ''));
  return p ? { ...p } : null;
}

export function listDishesForCity(cityId) {
  return mappedDishes.filter((d) => d.cityId === cityId);
}

export function findDishPlace(dishId) {
  return mappedDishes.find((d) => d.id === dishId) || null;
}

export function distributionByProvince() {
  const cuisine = Object.fromEntries(
    PROVINCES.map((p) => [p.id, { total: 0, counts: Object.fromEntries(CUISINES.map((c) => [c.id, 0])) }])
  );
  const taste = Object.fromEntries(
    PROVINCES.map((p) => [p.id, { total: 0, counts: Object.fromEntries(TASTES.map((t) => [t.id, 0])) }])
  );
  for (const dish of mappedDishes) {
    if (!dish.provinceId) continue;
    const c = cuisine[dish.provinceId];
    const t = taste[dish.provinceId];
    if (c) {
      c.total += 1;
      c.counts[dish.cuisine] = (c.counts[dish.cuisine] || 0) + 1;
    }
    if (t) {
      t.total += 1;
      for (const id of dish.tastes) t.counts[id] = (t.counts[id] || 0) + 1;
    }
  }
  return { cuisine, taste };
}

/** 供 /api/map/catalog 使用的完整只读目录。 */
export function mapCatalog() {
  return {
    meta: MAP_META,
    provinces: listProvinces(),
    cities: listCities(),
    dishes: mappedDishes,
    distribution: distributionByProvince(),
    categories: {
      cuisines: CUISINES.map((c) => ({ id: c.id, name: c.name, color: c.accent, en: c.en })),
      tastes: TASTES.map((t) => ({ id: t.id, name: t.name, color: t.color, en: t.en }))
    }
  };
}

export function cityDetail(cityId) {
  const city = findCity(cityId);
  if (!city) return null;
  const dishes = listDishesForCity(city.id);
  const cuisines = {};
  const tastes = {};
  for (const dish of dishes) {
    cuisines[dish.cuisine] = (cuisines[dish.cuisine] || 0) + 1;
    for (const taste of dish.tastes) tastes[taste] = (tastes[taste] || 0) + 1;
  }
  return { city, dishes, cuisines, tastes };
}

export function allDishIds() {
  return DISHES.map((d) => d.id);
}

export function dishExists(id) {
  return DISH_BY_ID.has(String(id || ''));
}

export { DISH_BY_ID, CITY_BY_ID, PROVINCE_BY_ID };