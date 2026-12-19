/**
 * src/utils/vehicle-display.js
 * ─────────────────────────────────────────────────────────────
 * 车辆审核页与车辆详情页共用的字段分组、状态/人员文案和 DOM 渲染。
 * 两处显示必须保持同一套字段与顺序，避免「审核时看不全、详情里才出现」。
 */

const PLATE_REGIONS = new Map([['mainland', '中国大陆'], ['hk', '中国香港']]);

/** 车辆资料分组：覆盖审核接口返回的全部车辆字段（提交/审核元信息单独放在元信息区）。 */
export const VEHICLE_FIELD_GROUPS = [
  {
    title: '基本信息',
    fields: [
      ['id', '车辆 ID'], ['selfNo', '自编号'], ['company', '公司'], ['branch', '分公司 / 车队'],
      ['model', '车型'], ['vehicleType', '车辆类型'], ['operationStatus', '运营状态'], ['fuelType', '燃料类型'],
    ],
  },
  {
    title: '车牌与识别信息',
    fields: [
      ['platePrefix', '车牌前缀'], ['plateSuffix', '车牌后缀'], ['plate', '车牌号'], ['plateRegion', '车牌地区'],
      ['vin', 'VIN 码'], ['factoryNo', '出厂编号'],
    ],
  },
  {
    title: '动力与底盘',
    fields: [
      ['engine', '发动机'], ['motor', '电机'], ['battery', '电池'], ['transmission', '变速器'],
      ['axle', '车桥'], ['chassis', '底盘'], ['tire', '轮胎'], ['suspension', '悬挂'],
    ],
  },
  {
    title: '车身与日期',
    fields: [
      ['step', '踏步'], ['airConditioner', '空调'], ['door', '车门'], ['factoryDate', '出厂日期'],
      ['onlineDate', '上线日期'], ['scrapDate', '报废日期'], ['remark', '备注', true],
    ],
  },
];

/** 待审核卡片和详情页共同展示的提交信息。 */
export const VEHICLE_META_FIELDS = [
  ['writerLabel', '提交人'], ['writeTime', '提交时间'],
];

/** 详情页额外展示的审核信息。 */
export const VEHICLE_REVIEW_FIELDS = [
  ['statusText', '审核状态'], ['passerLabel', '审核人'], ['passTime', '审核时间'],
];

export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text != null) node.textContent = text;
  return node;
}

export function plateRegionLabel(value) {
  return PLATE_REGIONS.get(value) ?? value;
}

export function personLabel(name, id) {
  const text = typeof name === 'string' ? name.trim() : '';
  const hasId = id !== null && id !== undefined && id !== '';
  if (text && hasId) return `${text}（ID ${id}）`;
  if (text) return text;
  return hasId ? `ID ${id}` : '—';
}

export function vehicleStatus(item) {
  if (item.pass === 1) return { key: 'approved', text: '已通过' };
  if (item.pass === -1) return { key: 'rejected', text: '已驳回' };
  return { key: 'pending', text: '待审核' };
}

export function vehicleTitle(item) {
  return [item.company, item.model].filter(Boolean).join(' · ') || '车辆资料';
}

/** 生成卡片/详情页统一使用的展示视图（补充人员名称与状态文案）。 */
export function vehicleView(item) {
  const status = vehicleStatus(item);
  return {
    ...item,
    writerLabel: personLabel(item.writerName, item.writer),
    passerLabel: personLabel(item.passerName, item.passer),
    statusText: status.text,
    statusKey: status.key,
  };
}

/** 渲染一组字段为 .detail-info-grid（与时刻表详情的数据网格一致）。 */
export function createDetailFields(item, fields) {
  const list = element('dl', null, 'detail-info-grid');
  for (const [key, label, wide] of fields) {
    const raw = item[key];
    const value = key === 'plateRegion' ? plateRegionLabel(raw) : raw;
    const field = element('div', null, `detail-info-item${wide ? ' full-width' : ''}`);
    field.append(element('dt', label, 'detail-label'), element('dd', value ?? '—', 'detail-value'));
    list.append(field);
  }
  return list;
}

export function createMetaRow(label, value) {
  const row = element('div', null, 'detail-meta-row');
  row.append(element('span', label, 'detail-meta-label'), element('span', value ?? '—', 'detail-meta-value'));
  return row;
}

export function appendVehicleSections(container, item, { card = false } = {}) {
  for (const group of VEHICLE_FIELD_GROUPS) {
    const section = element('section', null, card ? 'detail-card vehicle-detail-card' : 'vehicle-section');
    section.append(element('h3', group.title, 'detail-section-title'), createDetailFields(item, group.fields));
    container.append(section);
  }
  return container;
}
