'use client';
import { useEffect, useState } from 'react';

export function useCalendarNow() {
  // Local clock refreshes without reloading events or writing preferences.
  const [now,setNow]=useState(()=>new Date());
  useEffect(()=>{
    const update=()=>setNow(previous=>{
      const current=new Date();
      return Math.floor(current.getTime()/60000)===Math.floor(previous.getTime()/60000)?previous:current;
    });
    update();
    const timer=window.setInterval(update,1000);
    document.addEventListener('visibilitychange',update);
    return ()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',update);};
  },[]);
  return now;
}
