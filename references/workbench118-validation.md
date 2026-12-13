# 1.18.0 验证记录

本次修改：树相机最小scale=0.1；滑块min=10；滚轮、加减、fit共用边界，上限2.5不变。
全部single/dual/focus/quad/nine/sixteen模式共用工具栏样式；隐藏控件不预留行，空间不足自然换行。
定向pytest：32 passed in 5.66s，exit 0；涵盖toolbar116、toolbar111、board113、tree与tree-camera113。
此前一轮31 passed/1 failed是board113测试仍查旧模式限定选择器；同步预期后重跑上述32项全部通过。
源码与两套HTML已更新；事件块不变。未为这两项小改动重跑完整套件，未另做浏览器排版实测。
1.17历史完整回归615 passed、1 skipped、0 failed，记录保持原样，不推定为本版完整回归。
原始FCS/WSP只读；共享只包含源码、参考与测试，不包含真实数据或报告。
