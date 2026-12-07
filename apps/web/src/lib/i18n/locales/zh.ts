import type { Strings } from './ar';

export const zh: Strings = {
  code: 'zh', dir: 'ltr', dateLocale: 'zh-CN', name: '中文', short: '中文',
  meta: { title: 'AWCIT GPS | 实时车辆与车队追踪', description: '在实时地图上追踪车队：速度、点火与电量，行程与日报，以及超速和进出区域的提醒。由 awcit.tech 的 AWCIT 提供。' },
  appName: 'AWCIT GPS',
  login: { title: '登录', email: '邮箱', password: '密码', submit: '登录', error: '邮箱或密码不正确', showPassword: '显示密码', hidePassword: '隐藏密码' },
  nav: {
    vehicles: '车辆', alerts: '提醒', history: '历史', reports: '报表', commands: '发送指令',
    camera: '摄像头与媒体', sharing: '共享', activation: 'GPS 设备激活', maintenance: '维护',
    tasks: '任务', drivers: '司机', geofences: '地理围栏', roads: '道路', cases: '重要事件',
    summary: '汇总', logout: '退出', collapse: '收起菜单', expand: '展开菜单',
    soon: '即将推出', soonHint: '此界面在当前版本中尚不可用',
 },
  account: { title: '账户', admin: '管理员', viewer: '查看者' },
  status: { moving: '行驶中', idle: '怠速（发动机开启）', stopped: '停止（发动机熄火）', offline: '离线' },
  vehicle: { speed: '速度', ignition: '点火', on: '开启', off: '关闭', lastUpdate: '时间', limit: '限速', plate: '车牌', battery: '电量', address: '地址', none: '暂无数据', kmh: '公里/时', distanceToday: '今日里程', trips: '行程', replay: '回放行程', noTripToday: '今日无行程', powerVehicle: '车辆供电', powerInternal: '内部电池', volt: '伏', data: '车辆数据', state: '状态', power: '供电来源' },
  map: { showList: '显示车辆列表', hideList: '隐藏车辆列表', fullscreen: '全屏', street: '地图', satellite: '卫星', satelliteAr: '卫星（阿拉伯语地名）', satelliteEn: '卫星（英语地名）', fitAll: '显示全部车辆', layers: '地图类型', zoomIn: '放大', zoomOut: '缩小', settings: '设置' },
  widgets: {
    sensors: '传感器', maintenance: '保养', cameras: '摄像头', state: '状态',
    stopDuration: '停止时长', driver: '驾驶员', engineState: '发动机状态', engineHours: '发动机小时',
    weight: '载重', satellites: '卫星', odometer: '里程表', showOnMap: '在地图上显示',
    emptyMaintenance: '暂无保养记录', emptyCameras: '暂无摄像头记录',
    addService: '添加保养', addCamera: '添加摄像头',
    pin: '将卡片栏固定为整页宽度', unpin: '取消固定卡片栏', collapse: '收起卡片栏', show: '显示卡片栏',
    duration: (h: number, m: number) => `${h}小时${m}分`,
  },
   navShort: { vehicles: '车辆', alerts: '告警', history: '历史', reports: '报表', geofences: '围栏', logout: '退出' },
  list: { title: '车辆', search: '按名称或车牌搜索', vehicleCol: '车辆', all: '全部', empty: '暂无车辆', add: '添加车辆', filters: '筛选', fullView: '完整视图', select: '选择车辆', options: '列表选项', clear: '清除选择', count: (n: number) => `${n} 辆车`, backToMap: '返回地图', chooseStatus: '选择状态...', selectAll: '全选', apply: '应用', addTitle: '添加车辆' },
  menu: { label: '车辆选项', lastHour: '查看最近一小时', today: '查看今天', yesterday: '查看昨天', commands: '发送指令', follow: '跟随', share: '分享' },
  follow: { on: (name: string) => `正在跟随 ${name}`, stop: '停止跟随' },
  alerts: {
    title: '提醒', empty: '暂无提醒', markAll: '全部标为已读',
    type: { overspeed: '超速', geofence_enter: '进入区域', geofence_exit: '离开区域' },
    filterAll: '全部类型', unreadOnly: '仅未读',
  },
  settings: {
    title: '设置', vehicles: '车辆', devices: '设备', add: '添加', name: '名称', plate: '车牌号', limit: '限速（公里/时）',
    imeiOptional: '可选：将 GPS 设备绑定到此车辆',
    imei: 'IMEI（15 位）', vehicle: '车辆', unassigned: '未分配车辆', save: '保存', adminOnly: '仅管理员',
  },
  trips: {
    title: '行程', vehicle: '车辆', date: '日期', empty: '当天没有行程', distance: '距离', maxSpeed: '最高速度',
    duration: '时长', start: '开始', end: '结束', running: '进行中', play: '播放', speed: '回放速度', pause: '暂停', pick: '选择要查看的行程', km: '公里', min: '分', noPoints: '此行程没有轨迹点',
  },
  reports: {
    title: '报表', tabs: { trips: '行程', stops: '停留', summary: '每日汇总' }, allVehicles: '全部车辆', from: '从', to: '至',
    export: '导出 CSV', empty: '该时段没有数据', vehicle: '车辆', day: '日期', trips: '行程数', distance: '距离（公里）',
    maxSpeed: '最高速度', drive: '行驶时长（分）', stop: '停留时长（分）', startTime: '开始', endTime: '结束', duration: '时长（分）',
    location: '位置', open: '进行中', limitNote: '显示该时段每辆车最近 200 条行程', total: '合计',
  },
  geofences: {
    title: '区域', add: '添加区域', name: '区域名称', radius: '半径（米）', vehicles: '关联车辆', onEnter: '进入时提醒', onExit: '离开时提醒',
    hint: '点击地图设置区域中心', save: '保存区域', remove: '删除', empty: '暂无区域', adminOnly: '仅管理员可添加区域',
  },
  theme: { light: '切换到浅色模式', dark: '切换到深色模式' },
  common: { loading: '加载中...', error: '出错了', ago: '前', never: '从未连接', language: '语言', meter: '米', cancel: '取消', close: '关闭' },
  time: { now: '刚刚', minutes: (n: number) => `${n} 分钟前`, hours: (n: number) => `${n} 小时前`, days: (n: number) => `${n} 天前` },
};
