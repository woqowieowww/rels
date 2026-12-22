import {useState,type ComponentProps} from 'react';
import {TextInput as AstryxTextInput} from '@astryxdesign/core/TextInput';
export function TextInput(props:ComponentProps<typeof AstryxTextInput>){
 const [edited,Edited]=useState(false);
 let message='';
 if(edited){
  if(props.isRequired&&!props.value.trim())message='Заполните это поле';
  else if(props.type==='email'&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(props.value))message='Укажите email в формате name@example.org';
  else if(props.label==='Пароль'&&props.value.length<8)message='Нужно не менее 8 символов';
  else if(props.label==='ФИО пассажира'&&props.value.trim().length<5)message='Укажите полное имя пассажира';
  else if(props.label==='Номер учебного документа'&&props.value.length<6)message='Нужно не менее 6 символов';
 }
 return <AstryxTextInput {...props} status={props.status||(message?{type:'error',message}:undefined)} onChange={(value,event)=>{Edited(true);props.onChange?.(value,event);}}/>;
}
