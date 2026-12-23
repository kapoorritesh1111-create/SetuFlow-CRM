import type {Metadata} from 'next';
import type {ReactNode} from 'react';
import './globals.css';
export const metadata:Metadata={title:'SETU Meet',referrer:'no-referrer',robots:{index:false,follow:false}};
export default function Layout({children}:{children:ReactNode}) {return <html lang="en"><body>{children}</body></html>;}
