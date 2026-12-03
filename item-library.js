"use strict";

const itemGroups = [
  {"name":"手工工具","items":["剪刀","螺丝刀","尖嘴钳","斜口钳","剥线钳","镊子","活动扳手","卷尺","内六角扳手","手电筒"]},
  {"name":"测量与标记","items":["短直尺","三角尺","圆规","游标卡尺","水平尺"]},
  {"name":"胶带与粘贴","items":["绝缘胶带","纸胶带","固体胶"]},
  {"name":"书写与擦拭","items":["铅笔","自动铅笔","圆珠笔","钢笔","荧光笔","油性记号笔","橡皮"]},
  {"name":"文具与纸品","items":["订书机","回形针","长尾夹","打孔器","信封"]},
  {"name":"紧固与连接","items":["螺钉","六角螺母"]},
  {"name":"电路元件","items":["电阻","陶瓷电容","电解电容"]},
  {"name":"电子实训","items":["面包板","万用表"]},
  {"name":"电脑与配件","items":["U 盘","存储卡","读卡器","网线","HDMI 线","耳机","鼠标"]},
  {"name":"容器与取样","items":["塑料漏斗"]},
  {"name":"清洁与整理","items":["棉签"]},
  {"name":"教具与随身物品","items":["骰子","棋子","磁铁","钥匙"]}
];

const itemLibrary = itemGroups.flatMap(({ items }) => items);

if (typeof module === "object") module.exports = { itemGroups, itemLibrary };
