import {Button} from '@astryxdesign/core/Button';
import {Stack as AstryxStack} from '@astryxdesign/core/Stack';
import {Dialog} from '@astryxdesign/core/Dialog';
import type {ReactNode,MouseEventHandler,ComponentProps} from 'react';
export function Stack(props:ComponentProps<typeof AstryxStack>){
 return props.className?.includes('table-scroll')?<AstryxStack {...props} tabIndex={0} role="region" aria-label="Таблица с горизонтальной прокруткой"/>:<AstryxStack {...props}/>;
}
export function Action({children,onClick,primary=false,busy=false,disabled=false,type='button',href,label,pressed,expanded}:{children:string,onClick?:MouseEventHandler<HTMLButtonElement>,primary?:boolean,busy?:boolean,disabled?:boolean,type?:'button'|'submit',href?:string,label?:string,pressed?:boolean,expanded?:boolean}){
 return <Button label={label||children} children={children} size="md" variant={primary?'primary':'secondary'} type={type} onClick={onClick} isLoading={busy} isDisabled={disabled||busy} href={href} aria-pressed={pressed} aria-expanded={expanded}/>;
}
export function RailMark(){return <svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true" className="rail-mark"><path d="M13 5 8 35M27 5l5 30M12 12h16M11 20h18M10 28h21" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round"/></svg>;}
export function Notice({children,error=false}:{children:ReactNode,error?:boolean}){return <Stack as="aside" className={error?'notice error':'notice'} padding={4}><p role={error?'alert':'status'}>{children}</p></Stack>;}
export function Confirm({isOpen,title,children,onClose,onConfirm,busy=false,confirmLabel='Подтвердить возврат'}:{isOpen:boolean,title:string,children:ReactNode,onClose:()=>void,onConfirm:()=>void,busy?:boolean,confirmLabel?:string}){
 return <Dialog aria-label={title} isOpen={isOpen} onOpenChange={open=>{if(!open&&!busy)onClose();}} padding={4}><Stack gap={3}><h2>{title}</h2>{children}<Stack direction="horizontal" gap={2} wrap="wrap"><Action onClick={onClose} disabled={busy}>Отменить</Action><Action primary busy={busy} onClick={onConfirm}>{confirmLabel}</Action></Stack></Stack></Dialog>;
}
