import type { Strings } from './ar';

export const zh: Strings = {
  code: 'zh', dir: 'ltr', dateLocale: 'zh-CN', name: '中文',
  meta: { title: 'AWCIT GPS | 车辆与车队实时追踪', description: '在实时地图上追踪您的车队：速度、点火和电量，每日行程与报表，以及超速和进出区域提醒。AWCIT，awcit.tech。' },
  appName: 'AWCIT GPS',
  login: { title: '登录', email: '邮箱', password: '密码', submit: '登录', error: '邮箱或密码不正确' },
  nav: { map: '地图', trips: '行程', reports: '报表', geofences: '区域', alerts: '提醒', settings: '设置', logout: '退出', collapse: '收起菜单', expand: '展开菜单' },
  status: { moving: '行驶中', idle: '怠速（引擎开启）', stopped: '停车（引擎关闭）', offline: '离线' },
  vehicle: { speed: '速度', ignition: '点火', on: '开', off: '关', lastUpdate: '最后更新', limit: '限速', plate: '车牌', battery: '电量', address: '地址', none: '暂无数据', kmh: '公里/小时', distanceToday: '今日里程', trips: '行程', replay: '回放行程', noTripToday: '今天没有行程', powerVehicle: '车载电源', powerInternal: '内置电池', volt: '伏' },
  map: { showList: '显示车辆列表', hideList: '隐藏车辆列表', fullscreen: '全屏', street: '地图', satellite: '卫星', satelliteAr: '卫星（阿拉伯语地名）', satelliteEn: '卫星（英语地名）', fitAll: '显示所有车辆', layers: '地图类型', zoomIn: '放大', zoomOut: '缩小' },
  list: { title: '车辆', search: '按名称或车牌搜索', all: '全部', empty: '没有车辆' },
  alerts: {
    title: '提醒', empty: '没有提醒', markAll: '全部标为已读',
    type: { overspeed: '超速', geofence_enter: '进入区域', geofence_exit: '离开区域' },
    filterAll: '所有类型', unreadOnly: '仅未读',
  },
  settings: {
    title: '设置', vehicles: '车辆', devices: '设备', add: '添加', name: '名称', plate: '车牌号', limit: '限速（公里/小时）',
    imei: 'IMEI（15 位）', vehicle: '车辆', unassigned: '未绑定车辆', save: '保存', adminOnly: '仅管理员',
  },
  trips: {
    title: '行程', vehicle: '车辆', date: '日期', empty: '这一天没有行程', distance: '里程', maxSpeed: '最高速度',
    duration: '时长', start: '开始', end: '结束', running: '进行中', play: '播放', speed: '回放速度', pause: '暂停', pick: '选择一个行程查看', km: '公里', min: '分钟', noPoints: '此行程没有轨迹点',
  },
  reports: {
    title: '报表', tabs: { trips: '行程', stops: '停车', summary: '每日汇总' }, allVehicles: '所有车辆', from: '从', to: '到',
    export: '导出 CSV', empty: '此期间没有数据', vehicle: '车辆', day: '日期', trips: '行程数', distance: '里程（公里）',
    maxSpeed: '最高速度', drive: '行驶时长（分钟）', stop: '停车时长（分钟）', startTime: '开始', endTime: '结束', duration: '时长（分钟）',
    location: '位置', open: '进行中', limitNote: '显示期间内每辆车最近 200 个行程', total: '合计',
  },
  geofences: {
    title: '区域', add: '添加区域', name: '区域名称', radius: '半径（米）', vehicles: '关联车辆', onEnter: '进入时提醒', onExit: '离开时提醒',
    hint: '点击地图设置区域中心', save: '保存区域', remove: '删除', empty: '没有区域', adminOnly: '仅管理员可添加区域',
  },
  common: { loading: '加载中...', error: '出错了', ago: '前', never: '从未连接', language: '语言', meter: '米' },
  time: { now: '刚刚', minutes: (n: number) => `${n} 分钟前`, hours: (n: number) => `${n} 小时前`, days: (n: number) => `${n} 天前` },
};
